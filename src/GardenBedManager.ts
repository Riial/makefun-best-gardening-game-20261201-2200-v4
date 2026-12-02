// GardenBedManager.ts — the terraces themselves.
// Eight stone-and-timber beds in two terrace rows; six open at the
// start, two waiting under their stones until the herbalist pays for
// them. Each bed holds six plots. A plot remembers its soil moisture
// between days, grows its herb through four visible phases, and may
// sprout a weed that strangles growth until pulled.

import { makeRng, hashString, type Rng } from './Rng.js';
import type { Season, Weather } from './SeasonCalendar.js';
import { WEATHER_EFFECTS } from './SeasonCalendar.js';

export type SpeciesId = 'sunpetal' | 'dewleaf' | 'moonberry' | 'emberroot' | 'frostfern' | 'starbloom';

export interface Species {
  id: SpeciesId;
  name: string;
  /** Days from seed to harvest at multiplier 1.0. */
  growDays: number;
  seedPrice: number;
  sellPrice: number;
  favoured: Season;
  hard: Season;
  /** Harvest yield per plot. */
  yield: number;
  /** Petal / fruit colours the renderer paints with. */
  petal: string;
  petalDark: string;
  leaf: string;
  blurb: string;
}

export const SPECIES: Record<SpeciesId, Species> = {
  sunpetal: {
    id: 'sunpetal', name: 'Sunpetal', growDays: 3, seedPrice: 8, sellPrice: 24,
    favoured: 'Spring', hard: 'Winter', yield: 1,
    petal: '#f7b731', petalDark: '#e08a1e', leaf: '#5d8a4c',
    blurb: 'Golden rays for fever teas',
  },
  dewleaf: {
    id: 'dewleaf', name: 'Dewleaf', growDays: 2, seedPrice: 6, sellPrice: 16,
    favoured: 'Spring', hard: 'Summer', yield: 2,
    petal: '#7fd1c0', petalDark: '#3f9d8a', leaf: '#4f9d69',
    blurb: 'Cool leaves that hold the dew',
  },
  moonberry: {
    id: 'moonberry', name: 'Moonberry', growDays: 4, seedPrice: 12, sellPrice: 36,
    favoured: 'Autumn', hard: 'Summer', yield: 1,
    petal: '#8e7cc3', petalDark: '#5b4b9e', leaf: '#4a7c59',
    blurb: 'Dusk-blue berries for sleep draughts',
  },
  emberroot: {
    id: 'emberroot', name: 'Emberroot', growDays: 5, seedPrice: 15, sellPrice: 48,
    favoured: 'Summer', hard: 'Winter', yield: 1,
    petal: '#e4572e', petalDark: '#b23a1d', leaf: '#6b8f3e',
    blurb: 'Warm roots that mend winter chills',
  },
  frostfern: {
    id: 'frostfern', name: 'Frostfern', growDays: 4, seedPrice: 12, sellPrice: 38,
    favoured: 'Winter', hard: 'Summer', yield: 1,
    petal: '#cfe8ef', petalDark: '#8fb8c9', leaf: '#7ba05b',
    blurb: 'Silver fronds for clear sight',
  },
  starbloom: {
    id: 'starbloom', name: 'Starbloom', growDays: 6, seedPrice: 25, sellPrice: 85,
    favoured: 'Autumn', hard: 'Spring', yield: 1,
    petal: '#b565d8', petalDark: '#7d3fa3', leaf: '#557a46',
    blurb: 'Rare violet stars, priced like jewels',
  },
};

export const SPECIES_ORDER: SpeciesId[] = ['sunpetal', 'dewleaf', 'moonberry', 'emberroot', 'frostfern', 'starbloom'];

export type GrowthPhase = 'empty' | 'planted' | 'sprout' | 'blooming' | 'harvest';

export interface Plot {
  species: SpeciesId | null;
  /** 0..1 growth progress. */
  growth: number;
  /** 0..100 soil moisture, carried between days. */
  moisture: number;
  weed: boolean;
  /** Deterministic per-plot variation seed for the renderer. */
  seed: number;
}

export interface Bed {
  index: number;
  unlocked: boolean;
  unlockPrice: number;
  plots: Plot[];
}

export interface Rect { x: number; y: number; w: number; h: number }

/** Terrace geometry, shared by input, renderer and playtest. */
export const GARDEN = {
  x: 268, y: 118,
  bedW: 182, bedH: 158, gapX: 20, wallH: 30,
  cols: 4, rows: 2,
  plotCols: 3, plotRows: 2,
  padX: 12, padTop: 26, padBottom: 10,
};

export function bedRect(index: number): Rect {
  const col = index % GARDEN.cols;
  const row = Math.floor(index / GARDEN.cols);
  return {
    x: GARDEN.x + col * (GARDEN.bedW + GARDEN.gapX),
    y: GARDEN.y + row * (GARDEN.bedH + GARDEN.wallH),
    w: GARDEN.bedW, h: GARDEN.bedH,
  };
}

export function plotRect(bedIndex: number, plotIndex: number): Rect {
  const bed = bedRect(bedIndex);
  const col = plotIndex % GARDEN.plotCols;
  const row = Math.floor(plotIndex / GARDEN.plotCols);
  const innerW = bed.w - GARDEN.padX * 2;
  const innerH = bed.h - GARDEN.padTop - GARDEN.padBottom;
  const pw = innerW / GARDEN.plotCols;
  const ph = innerH / GARDEN.plotRows;
  return { x: bed.x + GARDEN.padX + col * pw + 2, y: bed.y + GARDEN.padTop + row * ph + 2, w: pw - 4, h: ph - 4 };
}

export const BED_COUNT = GARDEN.cols * GARDEN.rows;
export const PLOTS_PER_BED = GARDEN.plotCols * GARDEN.plotRows;
export const UNLOCK_PRICES = [0, 0, 0, 0, 0, 0, 150, 300];

export function phaseOf(plot: Plot): GrowthPhase {
  if (!plot.species) return 'empty';
  if (plot.growth >= 1) return 'harvest';
  if (plot.growth >= 0.65) return 'blooming';
  if (plot.growth >= 0.3) return 'sprout';
  return 'planted';
}

export interface DayReport {
  becameReady: { bed: number; plot: number; species: SpeciesId }[];
  weedsSprouted: number;
  dryBeds: number;
}

export class GardenBedManager {
  beds: Bed[] = [];
  private rng: Rng;

  constructor(seed: number) {
    this.rng = makeRng(seed).fork(23);
    for (let i = 0; i < BED_COUNT; i++) {
      const plots: Plot[] = [];
      for (let p = 0; p < PLOTS_PER_BED; p++) {
        plots.push({
          species: null, growth: 0, moisture: 45, weed: false,
          seed: hashString(`bed${i}-plot${p}`),
        });
      }
      this.beds.push({ index: i, unlocked: i < 6, unlockPrice: UNLOCK_PRICES[i] as number, plots });
    }
  }

  plot(bed: number, plot: number): Plot {
    return (this.beds[bed] as Bed).plots[plot] as Plot;
  }

  plant(bed: number, plot: number, species: SpeciesId): boolean {
    const p = this.plot(bed, plot);
    if (p.species || p.weed) return false;
    p.species = species;
    p.growth = 0.02;
    return true;
  }

  /** Water one plot: moisture jumps and the soil darkens in the renderer. */
  waterPlot(bed: number, plot: number, amount = 55): void {
    const p = this.plot(bed, plot);
    p.moisture = Math.min(100, p.moisture + amount);
  }

  pullWeed(bed: number, plot: number): boolean {
    const p = this.plot(bed, plot);
    if (!p.weed) return false;
    p.weed = false;
    return true;
  }

  /** Harvest a ready plot; returns the species and yield, or null. */
  harvest(bed: number, plot: number): { species: SpeciesId; yield: number } | null {
    const p = this.plot(bed, plot);
    if (!p.species || phaseOf(p) !== 'harvest') return null;
    const species = SPECIES[p.species];
    const out = { species: p.species, yield: species.yield };
    p.species = null;
    p.growth = 0;
    p.moisture = Math.max(15, p.moisture - 20);
    return out;
  }

  unlockBed(bed: number): boolean {
    const b = this.beds[bed] as Bed;
    if (b.unlocked) return false;
    b.unlocked = true;
    return true;
  }

  /**
   * One night passes: weather moves moisture, wet soil grows herbs,
   * weeds creep into rested plots. Soil state carries between days —
   * a bed watered yesterday still feeds roots this morning.
   */
  tickDay(weather: Weather, multiplierFor: (s: Species) => number): DayReport {
    const report: DayReport = { becameReady: [], weedsSprouted: 0, dryBeds: 0 };
    const fx = WEATHER_EFFECTS[weather];
    for (const bed of this.beds) {
      if (!bed.unlocked) continue;
      let bedDry = true;
      for (let pi = 0; pi < bed.plots.length; pi++) {
        const p = bed.plots[pi] as Plot;
        p.moisture = Math.max(0, Math.min(100, p.moisture + fx.moisture));
        if (p.moisture >= 25) bedDry = false;
        if (p.species) {
          const species = SPECIES[p.species];
          const wasReady = phaseOf(p) === 'harvest';
          if (p.moisture >= 25) {
            const weedDrag = p.weed ? 0.3 : 1;
            p.growth = Math.min(1, p.growth + (1 / species.growDays) * multiplierFor(species) * weedDrag);
          }
          if (!wasReady && phaseOf(p) === 'harvest') {
            report.becameReady.push({ bed: bed.index, plot: pi, species: p.species });
          }
        } else if (!p.weed && this.rng.chance(0.14)) {
          p.weed = true;
          report.weedsSprouted += 1;
        }
      }
      if (bedDry) report.dryBeds += 1;
    }
    return report;
  }

  /** Plots that want attention right now, for the Garden Notes panel. */
  attention(): { dry: number; weeds: number; ready: number; growing: number } {
    let dry = 0, weeds = 0, ready = 0, growing = 0;
    for (const bed of this.beds) {
      if (!bed.unlocked) continue;
      for (const p of bed.plots) {
        if (p.weed) weeds += 1;
        if (p.species) {
          growing += 1;
          if (phaseOf(p) === 'harvest') ready += 1;
          else if (p.moisture < 25) dry += 1;
        }
      }
    }
    return { dry, weeds, ready, growing };
  }

  /** Which plot (if any) sits under a point, for mouse targeting. */
  plotAt(x: number, y: number): { bed: number; plot: number } | null {
    for (const bed of this.beds) {
      const r = bedRect(bed.index);
      if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) continue;
      for (let pi = 0; pi < PLOTS_PER_BED; pi++) {
        const pr = plotRect(bed.index, pi);
        if (x >= pr.x && x <= pr.x + pr.w && y >= pr.y && y <= pr.y + pr.h) {
          return { bed: bed.index, plot: pi };
        }
      }
      return { bed: bed.index, plot: -1 };
    }
    return null;
  }

  /** Staging hook: set a plot to an exact state for screenshots and tests. */
  stagePlot(bed: number, plot: number, species: SpeciesId | null, growth: number, moisture: number, weed = false): void {
    const p = this.plot(bed, plot);
    p.species = species;
    p.growth = growth;
    p.moisture = moisture;
    p.weed = weed;
  }
}
