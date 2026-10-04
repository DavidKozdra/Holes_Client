const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// createVector() respects the game's degree mode. p5.Vector.fromAngle()
// creates a vector without an instance, so its heading remains in radians.
class Vec {
    constructor(x = 0, y = 0, degrees = true) { this.x = x; this.y = y; this.degrees = degrees; }
    copy() { return new Vec(this.x, this.y, this.degrees); }
    dist(v) { return Math.hypot(this.x - v.x, this.y - v.y); }
    add(v) { this.x += v.x; this.y += v.y; return this; }
    sub(v) { this.x -= v.x; this.y -= v.y; return this; }
    mult(n) { this.x *= n; this.y *= n; return this; }
    mag() { return Math.hypot(this.x, this.y); }
    setMag(n) { const m = this.mag(); return m ? this.mult(n / m) : this; }
    heading() { const r = Math.atan2(this.y, this.x); return this.degrees ? r * 180 / Math.PI : r; }
    setHeading(a) { const m = this.mag(); const r = this.degrees ? a * Math.PI / 180 : a; this.x = Math.cos(r) * m; this.y = Math.sin(r) * m; return this; }
    rotate(a) { return this.setHeading(this.heading() + a); }
    lerp(v, n) { this.x += (v.x - this.x) * n; this.y += (v.y - this.y) * n; return this; }
    static fromAngle(r) { return new Vec(Math.cos(r), Math.sin(r), false); }
}

function createGameContext({ files = [] } = {}) {
    let now = 10000;
    const events = [];
    const handlers = {};
    const math = Object.create(Math);
    math.random = () => 0.5;
    const context = {
        console: { log() {}, warn() {}, error() {} }, Math: math,
        Date: class extends Date { static now() { return now; } },
        setInterval: () => 1, setTimeout: () => 1, clearTimeout() {},
        floor: Math.floor, round: Math.round, abs: Math.abs,
        cos: d => Math.cos(d * Math.PI / 180), sin: d => Math.sin(d * Math.PI / 180),
        PI: Math.PI, TWO_PI: Math.PI * 2, TILESIZE: 32, CHUNKSIZE: 50, deltaTime: 30,
        random: (min = 1, max) => Array.isArray(min) ? min[0] : max === undefined ? min * 0.5 : min + (max - min) * 0.5,
        createVector: (x, y) => new Vec(x, y), p5: { Vector: Vec },
        checkParams() {}, getParamNames: () => [],
        getChunkKey: (x, y) => `${x},${y}`,
        getChunkFromPos: (chunks, p) => chunks[`${p.x},${p.y}`],
        socket: { emit: (event, data) => events.push({ event, data }), on: (event, fn) => { handlers[event] = fn; } },
        players: {}, curPlayer: null, camera: {}, mouseX: -100, mouseY: -100,
        SoundObj: class { constructor() { this.id = 1; } }, spawnFloatingText() {},
    };
    context.window = context;
    context.testMap = {
        chunks: {}, brains: [],
        globalToChunk(x, y) { const cx = Math.floor(x / 1600), cy = Math.floor(y / 1600); return { x: cx, y: cy, key: `${cx},${cy}` }; },
    };
    vm.createContext(context);
    const run = code => vm.runInContext(code, context);
    const load = file => vm.runInContext(fs.readFileSync(path.join(__dirname, '../../game', file), 'utf8'), context, { filename: file });
    const makeChunk = (cx = 0, cy = 0) => {
        const chunk = { cx, cy, data: Array(2500).fill(0), iron_data: Array(2500).fill(0), objects: [], projectiles: [], soundObjs: [], floatingTexts: [] };
        context.testMap.chunks[`${cx},${cy}`] = chunk;
        return chunk;
    };
    for (const file of files) load(file);
    return { context, run, load, events, handlers, makeChunk, setNow: n => { now = n; }, Vec };
}

module.exports = { createGameContext, Vec };
