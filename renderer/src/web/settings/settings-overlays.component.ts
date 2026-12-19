import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import type { DropAlertStatus } from '../../../../ipc/types';
import type { HudLayout, OverlaySizeKind } from '../background/models';
import { bridge } from '../background/bridge';
import { ConfigService, OVERLAY_SCALE_MAX, OVERLAY_SCALE_MIN, OVERLAY_SIZE_MAX, OVERLAY_SIZE_MIN, clampOverlayScale } from '../background/config.service';
import { IconComponent } from '../ui/icon.component';
import { SelectComponent, type SelectOption } from '../ui/select.component';
import { I18n, TPipe } from '../i18n/i18n';
import { SettingsState } from './settings.state';
import { FollowService } from '../builds/follow/follow.service';
import { ToolsService } from '../tools/tools.service';
import { SettingsAppearanceComponent } from './settings-appearance.component';
import { SettingsBehaviorComponent } from './settings-behavior.component';

// --- slot: gems ---
type GemsBlock = 'gems';

// --- slot: tree ---
import { treeSettingsActions, type TreeSettingsActions } from '../passive-tree/tree-settings';
type TreeBlock = 'tree';
interface Block {
  treeActions?: TreeSettingsActions;
}

// --- slot: stash ---
type StashBlock = 'stash';
import { StashSettings } from '../stash-prices/stash-settings';
interface Block {
  ctl?: StashSettings;
}

// --- slot: runes ---
type RunesBlock = 'runes';

// --- slot: follow ---
type FollowBlock = 'follow';

type BlockId = 'hud' | 'layouts' | 'item' | 'map' | 'compare' | 'price' | 'alarm' | 'note' | 'dropAlert' | GemsBlock | TreeBlock | StashBlock | RunesBlock | FollowBlock;
interface Block {
  id: BlockId;
  icon: string;
  title: string;
}

const SIZE_MIN = OVERLAY_SIZE_MIN;
const SIZE_MAX = OVERLAY_SIZE_MAX;
const RESTORED_MS = 1800;
// Test delay (5 s) plus the time the notice stays (8 s).
const NOTICE_TEST_MS = 13_000;

@Component({
  selector: 'app-settings-overlays',
  imports: [TPipe, IconComponent, SelectComponent, NgTemplateOutlet, SettingsAppearanceComponent, SettingsBehaviorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  templateUrl: './settings-overlays.component.html',
  styleUrl: './settings-sections.scss',
})
export class SettingsOverlaysComponent {
  protected readonly state = inject(SettingsState);
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  protected readonly tools = inject(ToolsService);
  private follow = inject(FollowService);
  // Result of "Testar aviso": waiting for the notice, or no followed build.
  protected readonly noticeTest = signal<'' | 'wait' | 'none'>('');
  protected readonly dropStatus = signal<DropAlertStatus | null>(null);

  protected async refreshDropStatus(): Promise<void> {
    this.dropStatus.set(await bridge.dropAlert.status());
  }

  protected async setDropAlertEnabled(ev: Event): Promise<void> {
    this.cfg.patch('dropAlert', { enabled: (ev.target as HTMLInputElement).checked });
    setTimeout(() => void this.refreshDropStatus(), 250);
  }

  protected setDropAlertDuration(raw: string): void {
    const n = Math.max(2, Math.min(12, Math.round(Number(raw) || 5)));
    this.cfg.patch('dropAlert', { durationSec: n });
  }

  protected async testDropAlert(): Promise<void> {
    await bridge.dropAlert.test();
  }

  protected testNotice(): void {
    const state = this.follow.testNotice() ? 'wait' : 'none';
    this.noticeTest.set(state);
    // Back to the normal hint once the notice had time to show and leave.
    setTimeout(() => this.noticeTest.update((k) => (k === state ? '' : k)), state === 'wait' ? NOTICE_TEST_MS : RESTORED_MS);
  }

  protected readonly scaleMin = OVERLAY_SCALE_MIN;
  protected readonly scaleMax = OVERLAY_SCALE_MAX;
  protected readonly sizeMin = SIZE_MIN;
  protected readonly sizeMax = SIZE_MAX;

  protected readonly blocks: Record<BlockId, Block> = {
    hud: { id: 'hud', icon: 'map', title: 'set.ov.hud' },
    layouts: { id: 'layouts', icon: 'route', title: 'set.ov.layouts' },
    item: { id: 'item', icon: 'info', title: 'set.ov.item' },
    map: { id: 'map', icon: 'compass', title: 'set.ov.map' },
    compare: { id: 'compare', icon: 'swords', title: 'set.ov.compare' },
    price: { id: 'price', icon: 'coins', title: 'set.ovSize.price' },
    alarm: { id: 'alarm', icon: 'bell', title: 'set.ovAlarm' },
    note: { id: 'note', icon: 'scroll', title: 'set.ovSize.note' },
    dropAlert: { id: 'dropAlert', icon: 'bell', title: 'dropAlert.title' },

    // --- slot: gems ---
    gems: { id: 'gems', icon: 'gem', title: 'gemsov.title' },

    // --- slot: tree ---
    tree: { id: 'tree', icon: 'branch', title: 'treeov.title', treeActions: treeSettingsActions() },

    // --- slot: stash ---
    stash: { id: 'stash', icon: 'bag', title: 'stashov.title', ctl: new StashSettings() },

    // --- slot: runes ---
    runes: { id: 'runes', icon: 'coins', title: 'runesov.title' },

    // --- slot: follow ---
    follow: { id: 'follow', icon: 'swords', title: 'set.follow.title' },
  };
  private readonly open = signal<ReadonlySet<BlockId>>(new Set());

  protected isOpen(id: BlockId): boolean {
    // While searching every block is open, so its rows can be found.
    return this.state.searching() || this.open().has(id);
  }

  protected toggle(id: BlockId): void {
    const opening = !this.open().has(id);
    this.open.update((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (opening && id === 'dropAlert') void this.refreshDropStatus();
  }

  protected keyName(k: 'regexMenu' | 'macroMenu'): string {
    return this.state.c().hotkeys[k] || '—';
  }

  protected readonly restored = signal<string>('');

  protected readonly posOptions = computed<SelectOption[]>(() => [
    { value: 'cursor', label: this.i18n.t('set.ov.comparePos.cursor') },
    { value: 'side', label: this.i18n.t('set.ov.comparePos.side') },
  ]);

  protected readonly layoutOptions = computed<SelectOption[]>(() => [
    { value: 'panel', label: this.i18n.t('settings.hudLayout.panel') },
    { value: 'bar', label: this.i18n.t('settings.hudLayout.bar') },
  ]);

  // The main process resizes the window.
  protected setLayout(layout: HudLayout): void {
    this.cfg.patch('hud', { layout: layout === 'bar' ? 'bar' : 'panel' });
  }

  protected setAlarmOverlay(ev: Event): void {
    this.tools.overlay.set((ev.target as HTMLInputElement).checked);
    this.tools.overlayClosed.set(false);
  }

  protected size(kind: OverlaySizeKind): number {
    return this.state.c().hud.sizes?.[kind] ?? 1;
  }

  protected setSize(kind: OverlaySizeKind, v: number | string): void {
    const value = Math.max(SIZE_MIN, Math.min(SIZE_MAX, Number(v) || 1));
    const sizes = { ...this.state.c().hud.sizes, [kind]: value };
    this.cfg.patch('hud', { sizes });
  }

  protected setHudScale(v: number | string): void {
    this.cfg.patch('hud', { scale: clampOverlayScale(Number(v)) });
  }

  protected setOpacity(v: number | string): void {
    this.cfg.patch('hud', { opacity: Math.max(0.4, Math.min(1, Number(v))) });
  }

  protected setComparePos(overlayPosition: 'cursor' | 'side'): void {
    this.cfg.patch('pob', { overlayPosition });
  }

  protected resetPosition(kind: 'hud' | 'alarm' | 'note' | 'layouts' | 'gems' | 'runes' | 'follow'): void {
    if (kind === 'hud') bridge.hud.resetPosition();
    else if (kind === 'layouts') bridge.layouts.resetPosition();
    else if (kind === 'gems') bridge.gems.resetPosition();
    else if (kind === 'runes') bridge.runes.resetPosition();
    else if (kind === 'follow') bridge.follow.resetPosition();
    else bridge.widgets.resetPosition(kind);
    this.restored.set(kind);
    setTimeout(() => this.restored.update((k) => (k === kind ? '' : k)), RESTORED_MS);
  }
}
