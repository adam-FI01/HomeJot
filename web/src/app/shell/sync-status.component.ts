import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { SyncService } from '../core/sync.service';

/** The always-visible sync dot: Synced, Syncing, Offline (n waiting) or Can't reach server. */
@Component({
  selector: 'hj-sync-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="sync-status" role="status" [title]="detail()" [attr.data-state]="sync.state()">
      <span class="sync-dot"></span>
      <span class="sync-text">{{ label() }}</span>
    </span>
  `,
})
export class SyncStatusComponent {
  protected readonly sync = inject(SyncService);
  private readonly now = signal(Date.now());

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 30_000);
    // Components live as long as the shell; clear on page unload is enough.
    addEventListener('pagehide', () => clearInterval(timer), { once: true });
  }

  protected readonly label = computed(() => {
    const n = this.sync.waiting();
    switch (this.sync.state()) {
      case 'synced':
        return `Synced · ${this.ago()}`;
      case 'syncing':
        return n ? `Syncing ${n} ${n === 1 ? 'change' : 'changes'}` : 'Connecting…';
      case 'offline':
        return n ? `Offline · ${n} ${n === 1 ? 'change' : 'changes'} waiting` : 'Offline';
      case 'unreachable':
        return "Can't reach server";
    }
  });

  protected readonly detail = computed(() => {
    const last = this.sync.lastSyncedAt();
    const when = last ? `Last synced ${new Date(last).toLocaleString()}` : 'Not synced yet on this device';
    switch (this.sync.state()) {
      case 'synced':
        return `All changes are on the server. ${when}.`;
      case 'syncing':
        return `Sending changes to the server. ${when}.`;
      case 'offline':
        return `Saved on this device; sends when you are back online. ${when}.`;
      case 'unreachable':
        return `Saved on this device. The server did not answer; HomeJot keeps retrying. ${when}.`;
    }
  });

  private ago(): string {
    const last = this.sync.lastSyncedAt();
    if (!last) return 'just now';
    const min = Math.floor((this.now() - last) / 60_000);
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    return new Date(last).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
}
