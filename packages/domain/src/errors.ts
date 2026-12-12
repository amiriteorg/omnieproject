// Errors the API turns into specific responses. Each carries only identifiers, never figures.

export class NoSoldBaselineError extends Error {
  readonly projectId: string;
  constructor(projectId: string) {
    super(`Project ${projectId} has no approved sold baseline`);
    this.name = "NoSoldBaselineError";
    this.projectId = projectId;
  }
}

// Someone else changed the record since it was read (FIN-013: conflicts are rejected, not merged).
export class VersionConflictError extends Error {
  readonly entity: string;
  readonly id: string;
  constructor(entity: string, id: string) {
    super(`${entity} ${id} was changed by someone else; reload and try again`);
    this.name = "VersionConflictError";
    this.entity = entity;
    this.id = id;
  }
}

export class TransitionError extends Error {
  constructor(entity: string, from: string, to: string) {
    super(`${entity} can't move from ${from} to ${to}`);
    this.name = "TransitionError";
  }
}

export class NotFoundError extends Error {
  constructor(entity: string, id: string) {
    super(`${entity} ${id} not found`);
    this.name = "NotFoundError";
  }
}

// Approvals and decisions record why (FIN-002).
export class RationaleRequiredError extends Error {
  constructor(action: string) {
    super(`${action} needs a rationale`);
    this.name = "RationaleRequiredError";
  }
}

// A forecast can only be approved with all three inputs; a draft may leave one out (FIN-011).
export class IncompleteForecastError extends Error {
  constructor(id: string) {
    super(`Forecast version ${id} can't be approved until every input is entered`);
    this.name = "IncompleteForecastError";
  }
}

export class InvalidInputError extends Error {
  readonly field: string;
  constructor(field: string, problem: string) {
    super(`${field}: ${problem}`);
    this.name = "InvalidInputError";
    this.field = field;
  }
}
