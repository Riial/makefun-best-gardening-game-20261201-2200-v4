// InventoryEconomy.ts — seeds, harvests, coins and the apothecary.
// The herbalist starts with a handful of seed packets and sixty coins.
// Harvests fill the crate; the crate sells at market price or fills
// apothecary orders at a premium. Twelve fulfilled orders win the
// year; three expired orders end it. Coins buy seeds, wider watering
// heads, deeper can bellies and the two stone-locked beds.

import { makeRng, type Rng } from './Rng.js';
import { SPECIES, SPECIES_ORDER, type SpeciesId } from './GardenBedManager.js';
import type { Season } from './SeasonCalendar.js';

export interface Order {
  id: number;
  species: SpeciesId;
  qty: number;
  reward: number;
  /** Days left before the apothecary gives up. */
  daysLeft: number;
  client: string;
}

export interface ShopRow {
  kind: 'seed' | 'can-head' | 'can-capacity' | 'bed' | 'sell' | 'order';
  label: string;
  detail: string;
  price: number;
  species?: SpeciesId;
  orderId?: number;
  bedIndex?: number;
  step?: number;
  enabled: boolean;
}

const CLIENTS = [
  'Widow Bramble', 'Brother Fenwick', 'Maud the Midwife', 'Old Tallow',
  'Sister Wren', 'Captain Sorrel', 'Auntie Myrrh', 'Pell the Carter',
];

export const ORDERS_TO_WIN = 12;
export const ORDERS_TO_LOSE = 3;

export class InventoryEconomy {
  coins = 60;
  totalEarned = 0;
  seeds: Record<SpeciesId, number> = {
    sunpetal: 6, dewleaf: 6, moonberry: 3, emberroot: 0, frostfern: 0, starbloom: 0,
  };
  harvestStock: Record<SpeciesId, number> = {
    sunpetal: 0, dewleaf: 0, moonberry: 0, emberroot: 0, frostfern: 0, starbloom: 0,
  };
  orders: Order[] = [];
  fulfilled = 0;
  expired = 0;
  capacityStep = 0;
  private nextOrderId = 1;
  private rng: Rng;

  constructor(seed: number, season: Season) {
    this.rng = makeRng(seed).fork(37);
    for (let i = 0; i < 3; i++) this.orders.push(this.rollOrder(season));
  }

  get won(): boolean {
    return this.fulfilled >= ORDERS_TO_WIN;
  }

  get lost(): boolean {
    return this.expired >= ORDERS_TO_LOSE;
  }

  get score(): number {
    return this.totalEarned + this.fulfilled * 100;
  }

  /** Orders favour the season's herbs: the apothecary asks for what ripens now. */
  private rollOrder(season: Season): Order {
    const favoured = SPECIES_ORDER.filter((id) => SPECIES[id].favoured === season);
    const pool = this.rng.chance(0.55) && favoured.length > 0 ? favoured : SPECIES_ORDER;
    const species = this.rng.pick(pool);
    const qty = this.rng.int(2, 5);
    const reward = Math.round(qty * SPECIES[species].sellPrice * 1.6);
    return {
      id: this.nextOrderId++,
      species, qty, reward,
      daysLeft: this.rng.int(4, 7),
      client: this.rng.pick(CLIENTS),
    };
  }

  takeSeed(species: SpeciesId): boolean {
    if (this.seeds[species] <= 0) return false;
    this.seeds[species] -= 1;
    return true;
  }

  addHarvest(species: SpeciesId, qty: number): void {
    this.harvestStock[species] += qty;
  }

  /** Sell every harvested herb at market price. Returns coins gained. */
  sellAll(): number {
    let gained = 0;
    for (const id of SPECIES_ORDER) {
      gained += this.harvestStock[id] * SPECIES[id].sellPrice;
      this.harvestStock[id] = 0;
    }
    this.coins += gained;
    this.totalEarned += gained;
    return gained;
  }

  canDeliver(order: Order): boolean {
    return this.harvestStock[order.species] >= order.qty;
  }

  deliver(orderId: number, season: Season): Order | null {
    const index = this.orders.findIndex((o) => o.id === orderId);
    if (index < 0) return null;
    const order = this.orders[index] as Order;
    if (!this.canDeliver(order)) return null;
    this.harvestStock[order.species] -= order.qty;
    this.coins += order.reward;
    this.totalEarned += order.reward;
    this.fulfilled += 1;
    this.orders.splice(index, 1);
    if (!this.won) this.orders.push(this.rollOrder(season));
    return order;
  }

  /** One night passes: deadlines shrink, expired orders are replaced. */
  tickDay(season: Season): { expiredNow: Order[] } {
    const expiredNow: Order[] = [];
    for (const order of this.orders) order.daysLeft -= 1;
    const stillOpen: Order[] = [];
    for (const order of this.orders) {
      if (order.daysLeft < 0) {
        expiredNow.push(order);
        this.expired += 1;
      } else {
        stillOpen.push(order);
      }
    }
    this.orders = stillOpen;
    while (this.orders.length < 3 && !this.lost && !this.won) {
      this.orders.push(this.rollOrder(season));
    }
    return { expiredNow };
  }

  buySeed(species: SpeciesId): boolean {
    const price = SPECIES[species].seedPrice;
    if (this.coins < price) return false;
    this.coins -= price;
    this.seeds[species] += 1;
    return true;
  }

  spend(amount: number): boolean {
    if (this.coins < amount) return false;
    this.coins -= amount;
    return true;
  }

  stockValue(): number {
    let total = 0;
    for (const id of SPECIES_ORDER) total += this.harvestStock[id] * SPECIES[id].sellPrice;
    return total;
  }

  totalSeeds(): number {
    return SPECIES_ORDER.reduce((sum, id) => sum + this.seeds[id], 0);
  }

  totalHarvest(): number {
    return SPECIES_ORDER.reduce((sum, id) => sum + this.harvestStock[id], 0);
  }

  /** Staging hook: set the purse and pantry to an exact state. */
  stage(coins: number, seeds: Partial<Record<SpeciesId, number>>, stock: Partial<Record<SpeciesId, number>>, fulfilled: number): void {
    this.coins = coins;
    this.totalEarned = Math.max(this.totalEarned, coins);
    for (const id of SPECIES_ORDER) {
      if (seeds[id] !== undefined) this.seeds[id] = seeds[id] as number;
      if (stock[id] !== undefined) this.harvestStock[id] = stock[id] as number;
    }
    this.fulfilled = fulfilled;
  }
}
