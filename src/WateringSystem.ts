// WateringSystem.ts — the copper can in the gardener's hand.
// The can holds a limited charge, refills at the rain barrel and the
// stone well, and grows through three heads: a single-plot rose, a
// three-plot bar, and a wide shower that soaks a whole bed. Every
// pour spends water, darkens soil at once, and throws droplets the
// renderer turns into arcs and ripples.

import { GARDEN, PLOTS_PER_BED, plotRect, type Rect } from './GardenBedManager.js';

export type CanLevel = 1 | 2 | 3;

export interface CanSpec {
  level: CanLevel;
  name: string;
  /** Plots watered per pour, described for the shop. */
  areaLabel: string;
  capacity: number;
  /** Water spent per pour. */
  cost: number;
  price: number;
}

export const CAN_SPECS: Record<CanLevel, CanSpec> = {
  1: { level: 1, name: 'Copper Rose', areaLabel: '1 plot', capacity: 6, cost: 1, price: 0 },
  2: { level: 2, name: 'Copper Bar', areaLabel: '3 plots in a row', capacity: 10, cost: 1, price: 120 },
  3: { level: 3, name: 'Copper Shower', areaLabel: 'whole bed', capacity: 16, cost: 2, price: 260 },
};

export const CAPACITY_UPGRADES = [
  { bonus: 4, price: 80, name: 'Wider Belly +4' },
  { bonus: 6, price: 150, name: 'Barrel Belly +6' },
];

export interface Droplet {
  x: number; y: number;
  vx: number; vy: number;
  life: number; maxLife: number;
  size: number;
}

export interface Ripple {
  x: number; y: number;
  r: number; maxR: number;
  life: number; maxLife: number;
}

/** The two refill points, in garden coordinates. */
export const REFILL_POINTS: { name: string; x: number; y: number; r: number }[] = [
  { name: 'Rain Barrel', x: 316, y: 512, r: 44 },
  { name: 'Stone Well', x: 1018, y: 512, r: 44 },
];

export class WateringSystem {
  level: CanLevel = 1;
  capacityBonus = 0;
  water: number;
  droplets: Droplet[] = [];
  ripples: Ripple[] = [];
  /** 0..1 pour animation clock; >0 while the can is tipped. */
  pourT = 0;
  pourTargets: Rect[] = [];

  constructor() {
    this.water = this.capacity;
  }

  get spec(): CanSpec {
    return CAN_SPECS[this.level];
  }

  get capacity(): number {
    return this.spec.capacity + this.capacityBonus;
  }

  get canPour(): boolean {
    return this.water >= this.spec.cost;
  }

  /** Plots a pour at (bed, plot) would soak at the current head. */
  areaFor(bed: number, plot: number): { bed: number; plot: number }[] {
    if (this.level === 1) return [{ bed, plot }];
    if (this.level === 3) {
      return Array.from({ length: PLOTS_PER_BED }, (_, p) => ({ bed, plot: p }));
    }
    // Level 2: the plot's row of three inside its bed.
    const row = Math.floor(plot / GARDEN.plotCols);
    return [0, 1, 2].map((c) => ({ bed, plot: row * GARDEN.plotCols + c }));
  }

  /**
   * Spend water and start the pour animation. Returns the soaked
   * plots, or an empty list when the can runs dry.
   */
  pour(bed: number, plot: number, fromX: number, fromY: number): { bed: number; plot: number }[] {
    if (!this.canPour) return [];
    this.water -= this.spec.cost;
    const targets = this.areaFor(bed, plot);
    this.pourTargets = targets.map((t) => plotRect(t.bed, t.plot));
    this.pourT = 0.0001;
    for (const rect of this.pourTargets) {
      for (let i = 0; i < 14; i++) {
        const tx = rect.x + 6 + Math.random() * (rect.w - 12);
        const ty = rect.y + 8 + Math.random() * (rect.h - 16);
        const flight = 0.34 + Math.random() * 0.16;
        this.droplets.push({
          x: fromX, y: fromY,
          vx: (tx - fromX) / flight,
          vy: (ty - fromY) / flight - 130,
          life: 0, maxLife: flight,
          size: 1.6 + Math.random() * 1.8,
        });
      }
      this.ripples.push({
        x: rect.x + rect.w / 2, y: rect.y + rect.h / 2,
        r: 3, maxR: Math.min(rect.w, rect.h) * 0.46, life: 0, maxLife: 0.7,
      });
    }
    return targets;
  }

  refill(): boolean {
    if (this.water >= this.capacity) return false;
    this.water = this.capacity;
    return true;
  }

  nearRefill(x: number, y: number): string | null {
    for (const point of REFILL_POINTS) {
      const dx = x - point.x;
      const dy = y - point.y;
      if (dx * dx + dy * dy <= point.r * point.r) return point.name;
    }
    return null;
  }

  upgradeHead(): boolean {
    if (this.level >= 3) return false;
    this.level = (this.level + 1) as CanLevel;
    this.water = this.capacity;
    return true;
  }

  upgradeCapacity(step: number): boolean {
    const spec = CAPACITY_UPGRADES[step];
    if (!spec) return false;
    this.capacityBonus += spec.bonus;
    this.water = this.capacity;
    return true;
  }

  /** Advance droplets, ripples and the pour clock. */
  update(dt: number): void {
    if (this.pourT > 0) {
      this.pourT += dt / 0.5;
      if (this.pourT >= 1) this.pourT = 0;
    }
    for (const d of this.droplets) {
      d.life += dt;
      d.vy += 520 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
    }
    this.droplets = this.droplets.filter((d) => d.life < d.maxLife);
    for (const r of this.ripples) {
      r.life += dt;
      r.r = 3 + (r.maxR - 3) * Math.min(1, r.life / r.maxLife);
    }
    this.ripples = this.ripples.filter((r) => r.life < r.maxLife);
  }

  /** Staging hook: freeze a pour mid-flight for the hero screenshot. */
  stagePour(bed: number, plot: number, fromX: number, fromY: number, freezeAt = 0.45): void {
    this.droplets = [];
    this.ripples = [];
    this.water = Math.max(this.water, this.spec.cost);
    this.pour(bed, plot, fromX, fromY);
    // Advance every droplet to the same frozen moment, deterministically.
    for (const d of this.droplets) {
      const t = d.maxLife * freezeAt;
      d.x += d.vx * t;
      d.y += d.vy * t + 260 * t * t;
      d.life = t;
    }
    this.pourT = freezeAt;
  }
}
