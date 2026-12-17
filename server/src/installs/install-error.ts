/** An install, update or check refused, with a reason code clients can tell apart. */
export class InstallError extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.name = "InstallError";
    this.reason = reason;
  }
}
