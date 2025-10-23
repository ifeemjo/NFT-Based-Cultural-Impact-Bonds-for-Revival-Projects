import { describe, it, expect, beforeEach } from "vitest";
import { Cl } from "@stacks/transactions";

type Project = { balance: bigint, released: bigint, status: string, lockedUntil: bigint };
type Milestone = { amount: bigint, released: boolean, verified: boolean, timestamp: bigint };
type Contribution = { amount: bigint };

const ERR_NOT_AUTHORIZED = 100;
const ERR_PROJECT_NOT_FOUND = 101;
const ERR_INSUFFICIENT_FUNDS = 102;
const ERR_INVALID_AMOUNT = 103;
const ERR_MILESTONE_NOT_FOUND = 104;
const ERR_ALREADY_RELEASED = 105;
const ERR_INVALID_MILESTONE_ID = 107;
const ERR_ORACLE_NOT_VERIFIED = 108;
const ERR_INVALID_STATUS = 109;
const ERR_INVALID_RECIPIENT = 112;
const ERR_INVALID_TIMESTAMP = 111;
const ERR_MAX_MILESTONES_EXCEEDED = 113;
const ERR_NO_FUNDS_TO_REFUND = 115;

class FundingEscrowMock {
  state: {
    escrowTotal: bigint;
    maxMilestones: bigint;
    oracleContract: string | null;
    adminPrincipal: string;
    projectFunds: Map<number, Project>;
    milestones: Map<string, Milestone>;
    contributions: Map<string, Contribution>;
  } = {
    escrowTotal: 0n,
    maxMilestones: 10n,
    oracleContract: null,
    adminPrincipal: "ST1ADMIN",
    projectFunds: new Map(),
    milestones: new Map(),
    contributions: new Map(),
  };
  blockHeight: number = 0;
  caller: string = "ST1ADMIN";
  stxTransfers: Array<{ amount: bigint; from: string; to: string }> = [];

  reset() {
    this.state = {
      escrowTotal: 0n,
      maxMilestones: 10n,
      oracleContract: null,
      adminPrincipal: "ST1ADMIN",
      projectFunds: new Map(),
      milestones: new Map(),
      contributions: new Map(),
    };
    this.blockHeight = 0;
    this.caller = "ST1ADMIN";
    this.stxTransfers = [];
  }

  getEscrowTotal(): { ok: boolean; value: bigint | number } {
    return { ok: true, value: this.state.escrowTotal };
  }

  setOracleContract(contractPrincipal: string): { ok: boolean; value: boolean | number } {
    if (this.caller !== this.state.adminPrincipal) return { ok: false, value: false };
    if (contractPrincipal === "SP000000000000000000002Q6VF78") return { ok: false, value: false };
    this.state.oracleContract = contractPrincipal;
    return { ok: true, value: true };
  }

  setMaxMilestones(newMax: bigint): { ok: boolean; value: boolean | number } {
    if (this.caller !== this.state.adminPrincipal) return { ok: false, value: false };
    if (newMax <= 0n) return { ok: false, value: false };
    this.state.maxMilestones = newMax;
    return { ok: true, value: true };
  }

  depositFunds(projectId: number, amount: bigint): { ok: boolean; value: boolean | number } {
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    const project = this.state.projectFunds.get(projectId);
    if (!project) return { ok: false, value: ERR_PROJECT_NOT_FOUND };
    if (project.status !== "active") return { ok: false, value: ERR_INVALID_STATUS };
    this.state.escrowTotal += amount;
    this.state.projectFunds.set(projectId, { ...project, balance: project.balance + amount });
    const key = `${projectId}-${this.caller}`;
    const current = this.state.contributions.get(key) || { amount: 0n };
    this.state.contributions.set(key, { amount: current.amount + amount });
    this.stxTransfers.push({ amount, from: this.caller, to: "contract" });
    return { ok: true, value: true };
  }

  addMilestone(projectId: number, milestoneId: number, amount: bigint, timestamp: number): { ok: boolean; value: boolean | number } {
    if (this.caller !== this.state.adminPrincipal) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!this.state.projectFunds.has(projectId)) return { ok: false, value: ERR_PROJECT_NOT_FOUND };
    if (amount <= 0n) return { ok: false, value: ERR_INVALID_AMOUNT };
    if (timestamp < this.blockHeight) return { ok: false, value: ERR_INVALID_TIMESTAMP };
    if (BigInt(milestoneId) >= this.state.maxMilestones) return { ok: false, value: ERR_MAX_MILESTONES_EXCEEDED };
    const project = this.state.projectFunds.get(projectId)!;
    if (amount > project.balance) return { ok: false, value: false };
    const key = `${projectId}-${milestoneId}`;
    if (this.state.milestones.has(key)) return { ok: false, value: false };
    this.state.milestones.set(key, { amount, released: false, verified: false, timestamp: BigInt(timestamp) });
    return { ok: true, value: true };
  }

  verifyMilestone(projectId: number, milestoneId: number): { ok: boolean; value: boolean | number } {
    if (!this.state.oracleContract || this.caller !== this.state.oracleContract) return { ok: false, value: ERR_ORACLE_NOT_VERIFIED };
    if (!this.state.projectFunds.has(projectId)) return { ok: false, value: ERR_PROJECT_NOT_FOUND };
    const key = `${projectId}-${milestoneId}`;
    const milestone = this.state.milestones.get(key);
    if (!milestone) return { ok: false, value: ERR_MILESTONE_NOT_FOUND };
    if (milestone.verified) return { ok: false, value: ERR_ALREADY_RELEASED };
    this.state.milestones.set(key, { ...milestone, verified: true });
    return { ok: true, value: true };
  }

  releaseFunds(projectId: number, milestoneId: number, recipient: string): { ok: boolean; value: boolean | number } {
    if (this.caller !== this.state.adminPrincipal) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!this.state.projectFunds.has(projectId)) return { ok: false, value: ERR_PROJECT_NOT_FOUND };
    const key = `${projectId}-${milestoneId}`;
    const milestone = this.state.milestones.get(key);
    if (!milestone) return { ok: false, value: ERR_MILESTONE_NOT_FOUND };
    if (!milestone.verified) return { ok: false, value: ERR_ORACLE_NOT_VERIFIED };
    if (milestone.released) return { ok: false, value: ERR_ALREADY_RELEASED };
    const project = this.state.projectFunds.get(projectId)!;
    if (milestone.amount > project.balance) return { ok: false, value: false };
    this.state.projectFunds.set(projectId, {
      ...project,
      balance: project.balance - milestone.amount,
      released: project.released + milestone.amount,
    });
    this.state.milestones.set(key, { ...milestone, released: true });
    this.state.escrowTotal -= milestone.amount;
    this.stxTransfers.push({ amount: milestone.amount, from: "contract", to: recipient });
    return { ok: true, value: true };
  }

  refundContributors(projectId: number): { ok: boolean; value: boolean | number } {
    if (this.caller !== this.state.adminPrincipal) return { ok: false, value: ERR_NOT_AUTHORIZED };
    const project = this.state.projectFunds.get(projectId);
    if (!project) return { ok: false, value: ERR_PROJECT_NOT_FOUND };
    if (project.status !== "failed") return { ok: false, value: ERR_INVALID_STATUS };
    if (project.balance <= 0n) return { ok: false, value: ERR_NO_FUNDS_TO_REFUND };
    this.state.projectFunds.set(projectId, { ...project, balance: 0n, status: "refunded" });
    this.state.escrowTotal -= project.balance;
    this.stxTransfers.push({ amount: project.balance, from: "contract", to: this.state.adminPrincipal });
    return { ok: true, value: true };
  }

  setProjectStatus(projectId: number, status: string): { ok: boolean; value: boolean | number } {
    if (this.caller !== this.state.adminPrincipal) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (!this.state.projectFunds.has(projectId)) return { ok: false, value: ERR_PROJECT_NOT_FOUND };
    if (!["active", "failed", "completed"].includes(status)) return { ok: false, value: ERR_INVALID_STATUS };
    const project = this.state.projectFunds.get(projectId)!;
    this.state.projectFunds.set(projectId, { ...project, status });
    return { ok: true, value: true };
  }
}

describe("FundingEscrow", () => {
  let contract: FundingEscrowMock;

  beforeEach(() => {
    contract = new FundingEscrowMock();
    contract.reset();
    contract.state.projectFunds.set(0, { balance: 0n, released: 0n, status: "active", lockedUntil: 0n });
  });

  it("deposits funds successfully", () => {
    const result = contract.depositFunds(0, 1000n);
    expect(result.ok).toBe(true);
    expect(contract.state.escrowTotal).toBe(1000n);
    expect(contract.state.projectFunds.get(0)?.balance).toBe(1000n);
    expect(contract.state.contributions.get("0-ST1ADMIN")?.amount).toBe(1000n);
    expect(contract.stxTransfers).toEqual([{ amount: 1000n, from: "ST1ADMIN", to: "contract" }]);
  });

  it("rejects deposit with invalid amount", () => {
    const result = contract.depositFunds(0, 0n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_AMOUNT);
  });

  it("rejects deposit for non-existent project", () => {
    const result = contract.depositFunds(99, 1000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_PROJECT_NOT_FOUND);
  });

  it("adds milestone successfully", () => {
    contract.depositFunds(0, 1000n);
    contract.blockHeight = 100;
    const result = contract.addMilestone(0, 0, 500n, 200);
    expect(result.ok).toBe(true);
    expect(contract.state.milestones.get("0-0")).toEqual({ amount: 500n, released: false, verified: false, timestamp: 200n });
  });

  it("rejects milestone with invalid amount", () => {
    const result = contract.addMilestone(0, 0, 0n, 200);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_AMOUNT);
  });

  it("verifies milestone successfully", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.depositFunds(0, 1000n);
    contract.addMilestone(0, 0, 500n, 200);
    contract.caller = "ST2ORACLE";
    const result = contract.verifyMilestone(0, 0);
    expect(result.ok).toBe(true);
    expect(contract.state.milestones.get("0-0")?.verified).toBe(true);
  });

  it("rejects verify milestone without oracle", () => {
    contract.depositFunds(0, 1000n);
    contract.addMilestone(0, 0, 500n, 200);
    const result = contract.verifyMilestone(0, 0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ORACLE_NOT_VERIFIED);
  });

  it("releases funds successfully", () => {
    contract.setOracleContract("ST2ORACLE");
    contract.depositFunds(0, 1000n);
    contract.addMilestone(0, 0, 500n, 200);
    contract.caller = "ST2ORACLE";
    contract.verifyMilestone(0, 0);
    contract.caller = "ST1ADMIN";
    const result = contract.releaseFunds(0, 0, "ST3RECIPIENT");
    expect(result.ok).toBe(true);
    expect(contract.state.projectFunds.get(0)?.balance).toBe(500n);
    expect(contract.state.projectFunds.get(0)?.released).toBe(500n);
    expect(contract.state.escrowTotal).toBe(500n);
    expect(contract.state.milestones.get("0-0")?.released).toBe(true);
    expect(contract.stxTransfers).toContainEqual({ amount: 500n, from: "contract", to: "ST3RECIPIENT" });
  });

  it("rejects release for unverified milestone", () => {
    contract.depositFunds(0, 1000n);
    contract.addMilestone(0, 0, 500n, 200);
    const result = contract.releaseFunds(0, 0, "ST3RECIPIENT");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ORACLE_NOT_VERIFIED);
  });

  it("refunds contributors successfully", () => {
    contract.depositFunds(0, 1000n);
    contract.setProjectStatus(0, "failed");
    const result = contract.refundContributors(0);
    expect(result.ok).toBe(true);
    expect(contract.state.projectFunds.get(0)?.balance).toBe(0n);
    expect(contract.state.projectFunds.get(0)?.status).toBe("refunded");
    expect(contract.state.escrowTotal).toBe(0n);
    expect(contract.stxTransfers).toContainEqual({ amount: 1000n, from: "contract", to: "ST1ADMIN" });
  });

  it("rejects refund for non-failed project", () => {
    contract.depositFunds(0, 1000n);
    const result = contract.refundContributors(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_STATUS);
  });

  it("sets project status successfully", () => {
    const result = contract.setProjectStatus(0, "completed");
    expect(result.ok).toBe(true);
    expect(contract.state.projectFunds.get(0)?.status).toBe("completed");
  });

  it("rejects invalid status", () => {
    const result = contract.setProjectStatus(0, "invalid");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_STATUS);
  });
});