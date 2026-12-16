/**
 * Content-script activation gate (FE-41 master switch × FE-16 domain gate).
 *
 * One owner for the two inputs that decide whether this frame may show ANY
 * in-page surface, and for the "boot at most once, then attach/detach"
 * lifecycle that follows from them.
 *
 * Why this exists (bug L2): the entry used to resolve the domain gate first
 * and RETURN early when the frame started blocked — the master-switch
 * subscription was never armed. A frame that booted later (settings synced
 * after the first sign-in, or the domain removed from the blacklist) then
 * ran with the default `masterEnabled = true` forever: the popup switch had
 * no effect on that tab, and a stored OFF was ignored. Here BOTH inputs are
 * read and subscribed before the first decision, on every boot path.
 */
export interface ActivationGateDeps {
  /** Current device-local master switch (FE-41). Must not reject. */
  readMaster: () => Promise<boolean>;
  /** Live master switch changes. */
  subscribeMaster: (listener: (enabled: boolean) => void) => void;
  /**
   * Whether THIS frame is blocked by the domain gate (FE-16). The caller owns
   * the fail-closed rule (missing settings cache → blocked). Must not reject.
   */
  readBlocked: () => Promise<boolean>;
  /** Fires when the cached settings (blacklist) may have changed. */
  subscribeBlocked: (listener: () => void) => void;
  /** Mount the full in-page stack — called at most once per frame. */
  boot: () => void;
  /** Re-attach (active) or tear down (inactive) an already booted stack. */
  apply: () => void;
}

export class ActivationGate {
  private masterEnabled = true;
  private domainBlocked = false;
  private booted = false;
  /** Serializes blacklist re-reads so a stale read never wins. */
  private blockedRead = 0;

  constructor(private readonly deps: ActivationGateDeps) {}

  /** Both gates open → surfaces may run. */
  get active(): boolean {
    return this.masterEnabled && !this.domainBlocked;
  }

  /** Whether the in-page stack has been mounted in this frame. */
  get isBooted(): boolean {
    return this.booted;
  }

  get isDomainBlocked(): boolean {
    return this.domainBlocked;
  }

  /**
   * Read + subscribe BOTH inputs, then make the first decision. A frame that
   * starts inactive stays pristine (zero DOM) until both gates open.
   */
  async start(): Promise<void> {
    this.masterEnabled = await this.deps.readMaster();
    this.deps.subscribeMaster((enabled) => {
      this.masterEnabled = enabled;
      this.sync();
    });
    this.domainBlocked = await this.deps.readBlocked();
    this.deps.subscribeBlocked(() => void this.reevaluateBlocked());
    this.sync();
  }

  private async reevaluateBlocked(): Promise<void> {
    const read = ++this.blockedRead;
    const next = await this.deps.readBlocked();
    if (read !== this.blockedRead || next === this.domainBlocked) return;
    this.domainBlocked = next;
    this.sync();
  }

  private sync(): void {
    if (!this.booted) {
      if (!this.active) return; // inert frame: nothing mounted, nothing to tear down
      this.booted = true;
      this.deps.boot();
      return;
    }
    this.deps.apply();
  }
}
