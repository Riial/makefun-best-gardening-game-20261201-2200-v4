// SynthAudio.ts — every sound Verdant Terrace makes, synthesised.
// No audio files: water is filtered noise, soil is a soft thump,
// harvests pluck a pentatonic string, coins ring a small bell, and a
// slow plucked melody drifts under the garden. Three buses (Music,
// SFX, UI) feed one master gain; the music ducks a little under each
// harvest so the pluck can speak. Everything starts on the first
// user gesture, as browsers require, and a mute button silences all.
export class SynthAudio {
    ctx = null;
    master = null;
    buses = null;
    musicTimer = null;
    musicStep = 0;
    muted = false;
    /** Create the context on first gesture; safe to call repeatedly. */
    unlock() {
        if (this.ctx) {
            if (this.ctx.state === 'suspended')
                void this.ctx.resume();
            return;
        }
        try {
            const Ctor = window.AudioContext ?? window.webkitAudioContext;
            this.ctx = new Ctor();
            this.master = this.ctx.createGain();
            this.master.gain.value = this.muted ? 0 : 0.9;
            this.master.connect(this.ctx.destination);
            const make = (level) => {
                const g = this.ctx.createGain();
                g.gain.value = level;
                g.connect(this.master);
                return g;
            };
            this.buses = { music: make(0.32), sfx: make(0.8), ui: make(0.5) };
            this.startMusic();
        }
        catch {
            this.ctx = null;
        }
    }
    toggleMute() {
        this.muted = !this.muted;
        if (this.master && this.ctx) {
            this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.ctx.currentTime, 0.03);
        }
        return this.muted;
    }
    tone(freq, dur, type, bus, gain = 0.2, slideTo, delay = 0) {
        if (!this.ctx || !this.buses)
            return;
        const t0 = this.ctx.currentTime + delay;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t0);
        if (slideTo)
            osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(this.buses[bus]);
        osc.start(t0);
        osc.stop(t0 + dur + 0.05);
    }
    noise(dur, filterFreq, bus, gain = 0.15, type = 'bandpass', delay = 0) {
        if (!this.ctx || !this.buses)
            return;
        const t0 = this.ctx.currentTime + delay;
        const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
        const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < len; i++)
            data[i] = Math.random() * 2 - 1;
        const src = this.ctx.createBufferSource();
        src.buffer = buffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = type;
        filter.frequency.value = filterFreq;
        filter.Q.value = 0.8;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(filter);
        filter.connect(g);
        g.connect(this.buses[bus]);
        src.start(t0);
    }
    /** Music ducks briefly so a reward sound can ring through. */
    duck() {
        if (!this.ctx || !this.buses)
            return;
        const t = this.ctx.currentTime;
        this.buses.music.gain.cancelScheduledValues(t);
        this.buses.music.gain.setTargetAtTime(0.14, t, 0.02);
        this.buses.music.gain.setTargetAtTime(0.32, t + 0.25, 0.18);
    }
    // ---- garden sounds -------------------------------------------------
    water() {
        this.noise(0.5, 2400, 'sfx', 0.16);
        this.noise(0.35, 900, 'sfx', 0.08, 'lowpass', 0.05);
    }
    plant() {
        this.tone(180, 0.14, 'sine', 'sfx', 0.22, 90);
        this.noise(0.08, 500, 'sfx', 0.1, 'lowpass');
    }
    dig() {
        this.noise(0.12, 420, 'sfx', 0.14, 'lowpass');
        this.tone(120, 0.1, 'triangle', 'sfx', 0.12, 70, 0.02);
    }
    weed() {
        this.noise(0.16, 1600, 'sfx', 0.1, 'highpass');
        this.tone(320, 0.12, 'triangle', 'sfx', 0.1, 520, 0.03);
    }
    harvest() {
        this.duck();
        const notes = [523.25, 659.25, 783.99];
        notes.forEach((f, i) => this.tone(f, 0.22, 'triangle', 'sfx', 0.16, undefined, i * 0.05));
    }
    coin() {
        this.duck();
        this.tone(1318.5, 0.12, 'sine', 'ui', 0.14);
        this.tone(1760, 0.2, 'sine', 'ui', 0.1, undefined, 0.06);
    }
    orderDone() {
        this.duck();
        [392, 523.25, 659.25, 783.99].forEach((f, i) => this.tone(f, 0.3, 'triangle', 'ui', 0.14, undefined, i * 0.07));
    }
    denied() {
        this.tone(196, 0.16, 'square', 'ui', 0.06, 147);
    }
    refill() {
        this.noise(0.4, 1200, 'sfx', 0.12);
        this.tone(440, 0.18, 'sine', 'sfx', 0.08, 660, 0.08);
    }
    dayBell() {
        this.tone(880, 0.5, 'sine', 'ui', 0.12);
        this.tone(1320, 0.35, 'sine', 'ui', 0.06, undefined, 0.02);
    }
    click() {
        this.tone(700, 0.05, 'triangle', 'ui', 0.08, 500);
    }
    // ---- ambient music -------------------------------------------------
    startMusic() {
        if (!this.ctx || this.musicTimer !== null)
            return;
        // A slow pentatonic drift: root, fifth, third — never in a hurry.
        const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25];
        const pattern = [0, 2, 4, 3, 5, 4, 2, 1, 0, 3, 4, 2];
        const step = () => {
            if (!this.ctx || this.muted)
                return;
            const idx = pattern[this.musicStep % pattern.length];
            const freq = scale[idx];
            this.tone(freq, 1.6, 'sine', 'music', 0.1);
            if (this.musicStep % 4 === 0)
                this.tone(freq / 2, 2.4, 'triangle', 'music', 0.05);
            this.musicStep += 1;
        };
        step();
        this.musicTimer = window.setInterval(step, 1150);
    }
    stopMusic() {
        if (this.musicTimer !== null) {
            window.clearInterval(this.musicTimer);
            this.musicTimer = null;
        }
    }
}
