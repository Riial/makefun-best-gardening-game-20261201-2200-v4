// SeasonCalendar.ts — the year wheel of Verdant Terrace.
// Four seasons of seven days. The calendar owns the day counter, the
// weather roll for each day, and the growth multiplier every herb feels
// from the season it is standing in. Everything else asks the calendar;
// nothing else advances time.

import { makeRng, type Rng } from './Rng.js';

export type Season = 'Spring' | 'Summer' | 'Autumn' | 'Winter';
export type Weather = 'Sunny' | 'Morning Mist' | 'Light Rain';

export const SEASONS: readonly Season[] = ['Spring', 'Summer', 'Autumn', 'Winter'];
export const DAYS_PER_SEASON = 7;
export const DAYS_PER_YEAR = DAYS_PER_SEASON * SEASONS.length;

export interface DayInfo {
  /** Absolute day number, 1-based, across years. */
  day: number;
  year: number;
  season: Season;
  /** 1..7 inside the season. */
  dayOfSeason: number;
  weather: Weather;
}

export interface SeasonPalette {
  /** Warm light wash laid over the garden (rgba). */
  lightWash: string;
  /** Sky / backdrop gradient stops, top to bottom. */
  sky: [string, string, string];
  /** Grass base colour. */
  grass: string;
  /** Grass shadow colour. */
  grassDark: string;
  /** Foliage accent used on terrace shrubs. */
  foliage: string;
  /** Ambient particle kind the season sheds. */
  ambient: 'petals' | 'fireflies' | 'leaves' | 'snow';
  /** Short line the calendar widget prints under the season name. */
  motto: string;
}

export const SEASON_PALETTES: Record<Season, SeasonPalette> = {
  Spring: {
    lightWash: 'rgba(255, 214, 140, 0.16)',
    sky: ['#bfe3f2', '#eaf6d8', '#fdf3cf'],
    grass: '#7fb069',
    grassDark: '#5d8a4c',
    foliage: '#a7c957',
    ambient: 'petals',
    motto: 'Sunpetal & Dewleaf race ahead',
  },
  Summer: {
    lightWash: 'rgba(255, 190, 90, 0.12)',
    sky: ['#a8dcf0', '#dff3c9', '#ffedb8'],
    grass: '#6aa84f',
    grassDark: '#4e7d3a',
    foliage: '#90be6d',
    ambient: 'fireflies',
    motto: 'Emberroot drinks the long light',
  },
  Autumn: {
    lightWash: 'rgba(255, 150, 60, 0.20)',
    sky: ['#f6cf9f', '#fbe3b9', '#fff0d0'],
    grass: '#9a9a52',
    grassDark: '#75763c',
    foliage: '#e07a3f',
    ambient: 'leaves',
    motto: 'Moonberry & Starbloom ripen gold',
  },
  Winter: {
    lightWash: 'rgba(170, 200, 235, 0.18)',
    sky: ['#c9d9e8', '#e8eef2', '#f7f3e8'],
    grass: '#8fa98f',
    grassDark: '#6d876d',
    foliage: '#b7c9a8',
    ambient: 'snow',
    motto: 'Frostfern keeps its silver edge',
  },
};

/** How each weather moves soil moisture overnight and bends growth. */
export const WEATHER_EFFECTS: Record<Weather, { moisture: number; growth: number; label: string }> = {
  Sunny: { moisture: -34, growth: 1.0, label: 'Dry soil by dusk' },
  'Morning Mist': { moisture: -12, growth: 1.12, label: 'Dew feeds slow roots' },
  'Light Rain': { moisture: 58, growth: 1.05, label: 'Rain waters every bed' },
};

export class SeasonCalendar {
  private rng: Rng;
  private day = 1;
  private weather: Weather = 'Sunny';

  constructor(seed: number) {
    this.rng = makeRng(seed).fork(11);
    this.weather = this.rollWeather(this.season);
  }

  get today(): DayInfo {
    const seasonIndex = Math.floor((this.day - 1) / DAYS_PER_SEASON) % SEASONS.length;
    return {
      day: this.day,
      year: Math.floor((this.day - 1) / DAYS_PER_YEAR) + 1,
      season: SEASONS[seasonIndex] as Season,
      dayOfSeason: ((this.day - 1) % DAYS_PER_SEASON) + 1,
      weather: this.weather,
    };
  }

  get season(): Season {
    return this.today.season;
  }

  get palette(): SeasonPalette {
    return SEASON_PALETTES[this.season];
  }

  /** Weather is kinder to rain in Spring and Autumn, harsher sun in Summer. */
  private rollWeather(season: Season): Weather {
    const table: Record<Season, [Weather, number][]> = {
      Spring: [['Sunny', 0.45], ['Morning Mist', 0.3], ['Light Rain', 0.25]],
      Summer: [['Sunny', 0.62], ['Morning Mist', 0.2], ['Light Rain', 0.18]],
      Autumn: [['Sunny', 0.4], ['Morning Mist', 0.3], ['Light Rain', 0.3]],
      Winter: [['Sunny', 0.34], ['Morning Mist', 0.33], ['Light Rain', 0.33]],
    };
    let roll = this.rng.next();
    for (const [weather, weight] of table[season]) {
      if (roll < weight) return weather;
      roll -= weight;
    }
    return 'Sunny';
  }

  /**
   * Growth multiplier for a herb standing in this season.
   * The herb's favoured season pays 1.5x, its hard season 0.6x.
   */
  growthMultiplier(favoured: Season, hard: Season): number {
    const season = this.season;
    const base = season === favoured ? 1.5 : season === hard ? 0.6 : 1.0;
    return base * WEATHER_EFFECTS[this.weather].growth;
  }

  /** Advance one day; returns what changed so the HUD can announce it. */
  advanceDay(): { info: DayInfo; seasonChanged: boolean; weatherChanged: boolean } {
    const before = this.today;
    this.day += 1;
    this.weather = this.rollWeather(this.season);
    const info = this.today;
    return {
      info,
      seasonChanged: info.season !== before.season,
      weatherChanged: info.weather !== before.weather,
    };
  }

  /** Test/staging hook: jump the wheel to an exact day and weather. */
  stageDay(day: number, weather: Weather): void {
    this.day = Math.max(1, day);
    this.weather = weather;
  }

  /** The next three days' seasons, for the calendar strip. */
  forecast(): { day: number; season: Season; dayOfSeason: number }[] {
    const out: { day: number; season: Season; dayOfSeason: number }[] = [];
    for (let i = 1; i <= 3; i++) {
      const d = this.day + i;
      out.push({
        day: d,
        season: SEASONS[Math.floor((d - 1) / DAYS_PER_SEASON) % SEASONS.length] as Season,
        dayOfSeason: ((d - 1) % DAYS_PER_SEASON) + 1,
      });
    }
    return out;
  }
}
