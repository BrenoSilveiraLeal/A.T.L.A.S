"use client";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { OfficeZone } from "@/core/office";
import type { Vote } from "@/core/committee";
import { lookFor, type PersonLook } from "@/core/people";
import { companyProfile } from "@/core/context";
import { meetingClock } from "@/core/meeting";
import { B3_CALENDAR, saoPauloClock, sessionEnd } from "@/core/b3-calendar";
import { NavGrid, type Rect } from "@/core/office-nav";
import { OfficeMap, type OfficeAgent, type AgentChart } from "./office-map";
import { FocusCard } from "./office-focus-card";
import Link from "next/link";
import { Building, LocateFixed, Maximize2, Minimize2, Moon, PersonStanding, Sun, Volume2, VolumeX } from "lucide-react";
import { SELLS_NEAR_HIGH } from "@/core/range";
import { ELEVATOR, OFFICE_GLASS, officeById, TOWER, wallSegments } from "@/core/building";
import { NIGHT_SKY, prefersNight, roundedRect, setNight as applyNight, SKY } from "./building/city";
import { buildSurroundings, SHAFT, shaftGlass } from "./building/tower";
import { CITY_NIGHT_STORAGE_KEY } from "./building/time-of-day";
import { drawOfficePlaque } from "./building/office-plaque";

/** This office's floor in the ATLAS tower. */
const FLOOR = officeById("dividendos")!.floor;

/**
 * 3D office in the style of a modern tech office. Every agent is a person (look from
 * core/people) labelled with name, stock, company, holding and today's trend.
 * Layout (owner, 26/10/2026: "remodelagem mais moderna"): along the back wall four council rooms,
 * the boss's office and the team meeting room, whose front wall carries the market room screen; three islands of four facing desks in the middle; the
 * market room with sofas around the chart wall on the right; reception, TV lounge and the
 * snack bar with the pool table along the front.
 * - Work: one desk per agent with the real candles of its stock and the price now.
 * - Four council rooms with four specialists each (Risco, Balanço, Estratégia, Previsão): an
 *   analysing agent walks in and the room shows the debate and the chart.
 * - The boss's office: the boss keeps the money and passes it to the agents; the wall shows the
 *   money at Genial and what each agent received.
 * - A supervisor walks the floor checking the desks and calls whoever has to go back to work.
 * - Rest: the snack bar (coffee, high tables, counter, pool), the TV lounge and the sofas of the
 *   market room. Labels are compact (name, stock, a status dot, today's move); the details show
 *   on hover or when the person is selected.
 * - Sound on: the beep plus a quiet office ambience (murmur, typing, a phone now and then).
 * - Team meeting (from 17:05 on trading days, as long as the conversation takes): everyone sits at the
 *   long table, the boss opens, each agent tells its day, the boss closes (core/meeting.ts).
 * - Pool: real balls on the table, players take turns and the balls roll, bounce and drop.
 * - Walking: people follow paths around the furniture on a floor grid (core/office-nav.ts), one
 *   person per seat.
 * - First person (owner, 27/10/2026): the owner takes over the boss and walks with W A S D, looking
 *   with the mouse, colliding with walls, furniture and people; the ceiling appears.
 * - When an agent goes back to work its computer beeps and flashes and it walks to the desk.
 * - In the ATLAS tower (owner, 01/11/2026): the office is a floor of the tower, with the city around
 *   it (building/city.ts), windows in the outside walls and an elevator where the entrance door was.
 *   Only the look changed; everything the office does is the same.
 * Walls work like The Sims "cutaway". Falls back to the 2D map without WebGL.
 */
type V2 = [number, number];
type Pose = "sit" | "stand" | "type" | "talk" | "chat" | "watch" | "cue" | "look" | "phone" | "sitPhone" | "phoneCoffee" | "sitPhoneCoffee";
interface Slot { pos: V2; face: number; pose: Pose; route: V2[] }
export interface Person {
  group: THREE.Group; rig: THREE.Group; head: THREE.Group; hips: THREE.Group[]; knees: THREE.Group[];
  shoulders: THREE.Group[]; elbows: THREE.Group[]; mug: THREE.Group; cue: THREE.Group; phone: THREE.Group;
}
interface Walker extends Person {
  label: CSS2DObject; labelEl: HTMLDivElement; bubble: CSS2DObject; bubbleEl: HTMLDivElement;
  path: V2[]; slot: Slot | null; key: string; phase: number; zone: OfficeZone | null;
  /** While resting: the current activity, its spot and how long until the next one. */
  rest: { activity: RestActivity; spot: number; timer: number } | null;
}
type Money = { deposited: number; free: number } | null;
export type Meeting = { day: string; created_at?: string; lines: { agentId: string; name: string; text: string }[]; summary: string[]; lessons: string[]; suggestions: string[] };
type RestActivity = "KITCHEN" | "TV" | "MARKET" | "POOL" | "STROLL";

export const S = 1.25; // people are drawn a little larger than life so they read well from above
export const SEAT_Y = 0.6;
const CORRIDOR_Z = -5;
const REST_ZONES: OfficeZone[] = ["COFFEE", "POOL", "OUT"];
/**
 * Three islands of four desks (owner, 26/10/2026: "uma mesa de frente para outra"): two desks side
 * by side facing two others, screens back to back. `dir` is the side the person sits on (+1 south,
 * facing north; −1 north, facing south); `lane` is the aisle used to reach the chair.
 */
interface DeskSpot { x: number; z: number; dir: 1 | -1; lane: number }
// Four islands: sixteen desks (owner, 27/10/2026: the team grew to sixteen agents).
const ISLANDS: V2[] = [[-19, 0.4], [-11.5, 0.4], [-4, 0.4], [3.5, 0.4]];
const DESKS: DeskSpot[] = ISLANDS.flatMap(([cx, cz]) => ([[-1, -1], [1, -1], [-1, 1], [1, 1]] as const)
  .map(([side, dir]): DeskSpot => ({ x: cx + side * 1.25, z: cz + dir * 0.55, dir, lane: cx + side * 3.2 })));
const seatOf = (d: DeskSpot): V2 => [d.x, d.z + d.dir * 1.05];
// Back wall, left to right (owner, 26/10/2026): four council rooms (each serving three agents), the
// boss's office (x 2.67 to 10.67) and the team meeting room (x 10.67 to 24).
const COUNCILS = [[-24, -17.33], [-17.33, -10.67], [-10.67, -4], [-4, 2.67]]
  .map(([x1, x2]) => ({ x1, x2, table: [(x1 + x2) / 2, -10.4] as V2, door: x2 - 1.4 }));
const SPECIALIST_SHIRTS = ["#22a06b", "#2f6fd6", "#f28c28", "#9b6bff"]; // Otimista, Pessimista, Riscos do mundo, Realista
// Snack bar (front right): two high tables and the counter along the right wall.
const KITCHEN_TABLES: V2[] = [[16.4, 7.6], [16.4, 11.4]];
/** Two chairs at each high table, west and east; the other two places are for standing. */
const KITCHEN_PLACES: V2[] = [[-0.95, 0], [0.95, 0], [0, -0.95], [0, 0.95]];
const KITCHEN_CHAIRS = 2;
// Where the council analysts stand for a coffee and a chat on their breaks (outside working hours).
const BREAK_SPOTS: [V2, number][] = [[[15, 6.4], Math.PI * 0.75], [[17.8, 6.4], -Math.PI * 0.75], [[15, 12.6], Math.PI * 0.25], [[17.8, 12.6], -Math.PI * 0.25],
  [[19.6, 9.4], Math.PI / 2], [[13.6, 9.0], -Math.PI / 2], [[-7.6, 7.8], Math.PI], [[3.8, 7.8], Math.PI],
  // Enough for all sixteen at once: around the pool, the TV lounge, the reception sofas and the hall.
  [[9.4, 11.0], Math.PI / 2], [[13.8, 11.4], -Math.PI / 2], [[-6.0, 6.9], Math.PI], [[2.2, 6.9], Math.PI],
  [[-14.0, 10.4], -Math.PI / 2], [[-12.6, 8.8], Math.PI / 2], [[7.4, 6.4], Math.PI * 0.75], [[8.8, 7.6], -Math.PI * 0.25]];
const BREAK_CHAT = ["Mais um café?", "Que dia na bolsa!", "Viu o dólar hoje?", "Amanhã tem mais.", "Esse café está ótimo.", "E aí, tudo certo?"];
/** The working day on B3 trading days, from `from` to the close (17:00). */
function workingHours(at: Date, from = "09:45") {
  const c = saoPauloClock(at);
  return !["Sat", "Sun"].includes(c.weekday) && !B3_CALENDAR[c.year]?.closed[c.date] && c.time >= from && c.time < sessionEnd(c.date);
}
/** The analysts sit down 30 min before the open (10:00) to read the charts and the news first. */
const ANALYSTS_FROM = "09:30";
const BAR_SPOTS: V2[] = [[21.5, 7.4], [21.5, 8.8], [21.5, 10.2]];
const POOL_TABLE: V2 = [11.6, 11];
// Market room: the chart screen hangs on the front wall of the meeting room (owner, 26/10/2026); a
// long sofa faces it and two sofas close the sides, around a coffee table.
const MARKET_SEATS: [V2, number][] = [[[15.8, 1.4], Math.PI], [[16.8, 1.4], Math.PI], [[17.8, 1.4], Math.PI], [[18.8, 1.4], Math.PI],
  [[13.6, -2.3], Math.PI / 2], [[13.6, -0.9], Math.PI / 2], [[21.0, -2.3], -Math.PI / 2], [[21.0, -0.9], -Math.PI / 2]];
const MARKET_LANE = 22.4;
const LOUNGE_LANE = 9;
const BOSS_X = 6.67;
// Plants (x, z, size) and floor lamps: drawn by the scene and kept out of everyone's way.
const PLANTS: [number, number, number][] = [
  ...COUNCILS.map((r, i): [number, number, number] => i === 0 ? [-23.2, -7.2, 0.8] : [r.x1 + 0.7, -13.2, 0.7]),
  [BOSS_X - 3.3, -13.2, 0.8], [11.4, -13.2, 0.8], [21.6, -12.8, 0.8], [-23, 7, 0.9], [-12.8, 12.6, 1], [22.9, -3.9, 1.0]];
const FLOOR_LAMPS: V2[] = [[-10.6, 12.8], [6.6, 12.8], [-22.6, 11.4]];
// Team meeting room: six chairs each side for the agents, the boss at the head of the table and the
// supervisor at the other end (owner, 26/10/2026); the door is where the fifth council room's was.
const MEETING_TABLE: V2 = [17.3, -10];
const MEETING_DOOR = 12.07;
const SIDE_X = [12.75, 14.1, 15.45, 16.8, 18.15, 19.5, 20.85, 22.2];
const MEETING_SEATS: { pos: V2; face: number }[] = [
  ...SIDE_X.map((x) => ({ pos: [x, -8.55] as V2, face: Math.PI })),
  ...SIDE_X.map((x) => ({ pos: [x, -11.45] as V2, face: 0 }))];
const BOSS_SEAT: V2 = [11.4, -10], SUPERVISOR_SEAT: V2 = [23.25, -10];
/**
 * Furniture and walls on the floor plan (x1, z1, x2, z2), for walking paths and first-person
 * collision. Chairs and small items stay out: people sit on them or walk past them.
 */
function officeObstacles(): Rect[] {
  const r: Rect[] = [];
  const box = (x: number, z: number, w: number, d: number) => r.push([x - w / 2, z - d / 2, x + w / 2, z + d / 2]);
  // Back rooms: side walls and the glass fronts with their doors.
  for (const x of [-17.33, -10.67, -4, 2.67, 10.67]) r.push([x - 0.1, -14, x + 0.1, -6]);
  const fronts: [number, number, number][] = [...COUNCILS.map((c): [number, number, number] => [c.x1, c.x2, c.door]), [2.67, 10.67, BOSS_X], [10.67, 24, MEETING_DOOR]];
  for (const [x1, x2, door] of fronts) { r.push([x1, -6.1, door - 0.8, -5.9]); r.push([door + 0.8, -6.1, x2, -5.9]); }
  for (const c of COUNCILS) box(c.table[0], c.table[1], 4.1, 1.95);
  box(MEETING_TABLE[0], MEETING_TABLE[1], 10.6, 2.2);
  box(BOSS_X, -10.6, 2.6, 1.2); box(BOSS_X - 2.3, -7.4, 2.0, 0.9); box(BOSS_X + 2.8, -8.4, 1.3, 0.7);
  // Desk islands (desks and divider) and the market room.
  for (const [cx, cz] of ISLANDS) box(cx, cz, 5.0, 2.2);
  box(17.3, -4.3, 7.4, 0.3); box(17.3, 1.4, 4.4, 0.9); box(13.6, -1.6, 0.9, 2.6); box(21.0, -1.6, 0.9, 2.6);
  box(17.3, -1.2, 0.84, 0.84); box(14.75, 1.5, 0.56, 0.56); box(19.85, 1.5, 0.56, 0.56); box(23.4, -2.6, 0.45, 0.45);
  // Bookshelves on the side walls.
  box(-23.4, -4.2, 0.5, 2.4); box(-23.4, 3.4, 0.5, 2.4); box(23.4, -0.5, 0.5, 2.4);
  // Reception, TV lounge, snack bar and pool.
  box(-19.5, 6.2, 7.4, 0.3); box(-19.5, 9.4, 3.6, 0.8);
  box(-2, 7.6, 5.8, 0.6); box(-5, 10.6, 4.6, 0.9); box(1.2, 10.6, 4.6, 0.9); box(-8.6, 9.4, 1.8, 1.8); box(4.8, 9.4, 1.8, 1.8); box(-2, 9.0, 1.2, 1.2);
  box(23.3, 8.2, 0.8, 5.2); // straight counter on the right wall
  // The curved counter and the refrigerator against the right wall.
  for (let i = 0; i < 4; i++) {
    const a = (i + 0.5) * Math.PI / 8, radius = 3.3;
    const turn = a + Math.PI / 2, c = Math.abs(Math.cos(turn)), s = Math.abs(Math.sin(turn));
    box(20 + radius * Math.cos(a), 10 + radius * Math.sin(a), c * 1.34 + s * 0.9, s * 1.34 + c * 0.9);
  }
  box(23.35, 4.8, 0.9, 1.1);
  for (const [x, z] of KITCHEN_TABLES) box(x, z, 1.1, 1.1);
  box(POOL_TABLE[0], POOL_TABLE[1], 3.2, 1.7);
  // Plants and floor lamps (owner, 27/10/2026: people were standing inside the plants).
  for (const [x, z, size] of PLANTS) box(x, z, 0.85 * size, 0.85 * size);
  for (const [x, z] of FLOOR_LAMPS) box(x, z, 0.75, 0.75);
  for (const [x, z] of [[9.4, 13.2], [14.2, 13.3], [19.0, 13.3], [-21.8, 12.2], [-20.6, 12.4], [-17.4, 12.2], [-2.9, 12.8], [0.4, 12.8]] as V2[]) box(x, z, 0.9, 0.9);
  return r;
}

/** Rectangle clipped to the same rounded-rectangle outline as the tower floor. */
function roundedFloorPatch(w: number, d: number, radius: number, x: number, z: number, patchW: number, patchD: number) {
  type P = [number, number];
  const outline = roundedRect(w, d, radius).getPoints(16).map((p): P => [p.x, p.y]);
  const signedArea = outline.reduce((sum, p, i) => sum + p[0] * outline[(i + 1) % outline.length][1] - outline[(i + 1) % outline.length][0] * p[1], 0);
  const sign = Math.sign(signedArea) || 1;
  let poly: P[] = [[x - patchW / 2, -z - patchD / 2], [x + patchW / 2, -z - patchD / 2], [x + patchW / 2, -z + patchD / 2], [x - patchW / 2, -z + patchD / 2]];
  for (let i = 0; i < outline.length && poly.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length];
    const inside = (p: P) => sign * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) >= -1e-7;
    const crossing = (p: P, q: P): P => {
      const dx = q[0] - p[0], dy = q[1] - p[1], ex = b[0] - a[0], ey = b[1] - a[1];
      const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / (dx * ey - dy * ex);
      return [p[0] + dx * t, p[1] + dy * t];
    };
    const next: P[] = [];
    for (let j = 0; j < poly.length; j++) {
      const p = poly[j], q = poly[(j + 1) % poly.length], pi = inside(p), qi = inside(q);
      if (pi && qi) next.push(q);
      else if (pi && !qi) next.push(crossing(p, q));
      else if (!pi && qi) next.push(crossing(p, q), q);
    }
    poly = next;
  }
  const shape = new THREE.Shape();
  if (poly.length) { shape.moveTo(...poly[0]); poly.slice(1).forEach((p) => shape.lineTo(...p)); shape.closePath(); }
  return new THREE.ShapeGeometry(shape, 4);
}

function meetingSlot(i: number): Slot {
  const { pos, face } = MEETING_SEATS[i % MEETING_SEATS.length], [x] = pos;
  const door: V2[] = [[MEETING_DOOR, CORRIDOR_Z], [MEETING_DOOR, -7.2]];
  const route: V2[] = face === Math.PI ? [...door, [x, -7.6]]
    : face === 0 ? [...door, [23.0, -7.2], [23.0, -11.8], [22.5, -12.2], [x, -12.2]]
      : [...door, [x, -7.2]];
  return { pos, face, pose: "talk", route };
}
const TV_SEATS: [V2, number][] = [[[-6.1, 10.6], Math.PI], [[-3.9, 10.6], Math.PI], [[0.1, 10.6], Math.PI], [[2.3, 10.6], Math.PI],
  [[-8.6, 9.4], Math.PI * 0.78], [[4.8, 9.4], -Math.PI * 0.78]];
const VOTE_LABEL: Record<Vote, string> = { A_FAVOR: "a favor", CONTRA: "contra", NEUTRO: "neutro" };
const brl = (v: number) => `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (v: number | null) => (v === null ? "—" : `${v >= 0 ? "+" : "−"}${brl(Math.abs(v))}`);
const tone = (v: number | null) => (v === null || Math.abs(v) < 0.005 ? "flat" : v > 0 ? "gain" : "loss");

/**
 * Seats of a council room: 0–3 the specialists side by side on the far side (Risco, Balanço,
 * Estratégia, Previsão), 4 the single chair of the agent who comes to ask, 5–6 standing spots
 * behind it for a rare second visitor.
 */
function councilSeat(room: number, seat: number): { pos: V2; face: number } {
  const [tx, tz] = COUNCILS[room].table;
  if (seat <= 3) return { pos: [tx + [-1.6, -0.55, 0.55, 1.6][seat], tz - 1.35], face: 0 };
  if (seat === 4) return { pos: [tx, tz + 1.35], face: Math.PI };
  return { pos: [tx + (seat === 5 ? -1.5 : 1.5), tz + 2.3], face: Math.PI };
}

function slotFor(zone: OfficeZone, index: number, desk: number): Slot {
  if (zone === "DESK") {
    const d = DESKS[desk % DESKS.length], [x, z] = seatOf(d), behind = z + d.dir * 0.85;
    return { pos: [x, z], face: d.dir === 1 ? Math.PI : 0, pose: "type", route: [[d.lane, CORRIDOR_Z], [d.lane, behind], [x, behind]] };
  }
  if (zone === "MEETING") {
    const room = index % COUNCILS.length, extra = Math.floor(index / COUNCILS.length) % 3, { pos, face } = councilSeat(room, 4 + extra);
    const door = COUNCILS[room].door;
    return { pos, face, pose: extra ? "stand" : "talk", route: [[door, CORRIDOR_Z], [door, -7.2], [pos[0], -8.0]] };
  }
  if (zone === "POOL") {
    // TV lounge: sofas facing the news TV.
    const [[x, z], face] = TV_SEATS[index % TV_SEATS.length];
    return { pos: [x, z], face, pose: "watch", route: [[-15.25, CORRIDOR_Z], [-15.25, 8.6], [x, 8.6]] };
  }
  // Snack bar: around the high tables, then at the counter, with a coffee, chatting.
  const spot = index % (KITCHEN_TABLES.length * 4 + BAR_SPOTS.length);
  if (spot >= KITCHEN_TABLES.length * 4) {
    const pos = BAR_SPOTS[spot - KITCHEN_TABLES.length * 4];
    return { pos, face: Math.PI / 2, pose: "chat", route: [[LOUNGE_LANE, CORRIDOR_Z], [LOUNGE_LANE, 6.2], [pos[0], 6.2]] };
  }
  const [tx, tz] = KITCHEN_TABLES[Math.floor(spot / 4)];
  const [dx, dz] = KITCHEN_PLACES[spot % 4];
  const pos: V2 = [tx + dx, tz + dz];
  return { pos, face: Math.atan2(-dx, -dz), pose: spot % 4 < KITCHEN_CHAIRS ? "talk" : "chat", route: [[LOUNGE_LANE, CORRIDOR_Z], [LOUNGE_LANE, 6.2], [pos[0], 6.2]] };
}

/**
 * Rest activities (owner, 25/10/2026: while resting they move around: coffee and chat in the
 * kitchen, TV, a look at the market panel, a game of pool, a stroll, instead of standing still).
 */
const REST_SPOTS: Record<RestActivity, number> = { KITCHEN: KITCHEN_TABLES.length * 4 + BAR_SPOTS.length, TV: 6, MARKET: MARKET_SEATS.length, POOL: 4, STROLL: 4 };
const REST_SAYS: Partial<Record<RestActivity, string[]>> = {
  MARKET: ["Deixa eu ver o painel...", "Olha esse gráfico!"], POOL: ["Sua vez!", "Essa foi boa!"], STROLL: ["Bom dia!", "Vou dar uma volta."],
};
function restSlot(activity: RestActivity, spot: number): Slot {
  if (activity === "KITCHEN") return slotFor("COFFEE", spot, 0);
  if (activity === "TV") return slotFor("POOL", spot, 0);
  if (activity === "MARKET") {
    // Seated on the market room sofas, looking at the charts and chatting.
    const [[x, z], face] = MARKET_SEATS[spot % MARKET_SEATS.length];
    const via: V2[] = face === Math.PI ? [[x, 0.4]] : [[face === Math.PI / 2 ? 14.6 : 20, 0.4], [face === Math.PI / 2 ? 14.6 : 20, z]];
    return { pos: [x, z], face, pose: "watch", route: [[MARKET_LANE, CORRIDOR_Z], [MARKET_LANE, 0.4], ...via] };
  }
  if (activity === "POOL") {
    const [px, pz] = POOL_TABLE;
    const spots: [V2, number, V2[]][] = [
      [[px - 1.9, pz], Math.PI / 2, []], [[px, pz - 1.5], 0, [[LOUNGE_LANE, pz - 1.5]]],
      [[px, pz + 1.5], Math.PI, [[LOUNGE_LANE, pz + 1.5]]], [[px + 1.9, pz], -Math.PI / 2, [[LOUNGE_LANE, 12.9], [px + 1.9, 12.9]]]];
    const [[x, z], face, via] = spots[spot % spots.length];
    return { pos: [x, z], face, pose: "cue", route: [[LOUNGE_LANE, CORRIDOR_Z], [LOUNGE_LANE, z], ...via] };
  }
  const spots: [V2, number][] = [[[6.4, 5.0], Math.PI / 2], [[7.6, 5.0], -Math.PI / 2], [[-13.4, 4.6], Math.PI / 2], [[-12.2, 4.6], -Math.PI / 2]];
  const [[x, z], face] = spots[spot % spots.length];
  return { pos: [x, z], face, pose: "chat", route: [[x < 0 ? -15.25 : 7, CORRIDOR_Z], [x, z - 0.8]] };
}

const hex = (c: string | number) => new THREE.Color(c);
const matte = (c: string | number, rough = 0.75) => new THREE.MeshStandardMaterial({ color: hex(c), roughness: rough, metalness: 0.02 });

/**
 * A person (origin at the feet, facing +z); `rig` moves down when seated. Owner, 26/10/2026: "mais
 * humanos, mais detalhes": ears, nose, eyes with whites, eyebrows, collar, belt, hands, optional
 * glasses and jacket; a coffee mug, a pool cue and a phone appear in the hands when used.
 */
export function makePerson(look: PersonLook): Person {
  const group = new THREE.Group(), rig = new THREE.Group();
  group.add(rig);
  const skin = matte(look.skin, 0.6), hair = matte(look.hair, 0.85), shirt = matte(look.shirt, 0.8), pants = matte(look.pants, 0.85);
  const jacket = look.jacket ? matte(look.jacket, 0.75) : shirt;
  const shoe = matte("#22252b", 0.4), dark = matte("#16181d", 0.3), lips = matte("#a2574b", 0.6), whites = matte("#f7f4ef", 0.4);
  const skinShade = matte(new THREE.Color(look.skin).multiplyScalar(0.85).getStyle(), 0.6);
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = rig) => {
    const mesh = new THREE.Mesh(geometry, material); mesh.position.set(x, y, z); mesh.castShadow = true; parent.add(mesh); return mesh;
  };
  const feminine = look.presentation === "feminine";
  const hips: THREE.Group[] = [], knees: THREE.Group[] = [], shoulders: THREE.Group[] = [], elbows: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(side * 0.1, 0.92, 0); rig.add(hip); hips.push(hip);
    add(new THREE.CapsuleGeometry(0.078, 0.3, 6, 12), pants, 0, -0.2, 0, hip);
    const knee = new THREE.Group(); knee.position.y = -0.42; hip.add(knee); knees.push(knee);
    add(new THREE.CapsuleGeometry(0.064, 0.3, 6, 12), look.skirt ? skin : pants, 0, -0.2, 0, knee);
    // Shoe: a rounded upper with the toe forward, a thin sole that follows it, and the ankle.
    add(new THREE.SphereGeometry(0.06, 20, 14), shoe, 0, -0.44, 0.05, knee).scale.set(0.95, 0.7, 2.1);
    add(new THREE.SphereGeometry(0.062, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), dark, 0, -0.455, 0.05, knee).scale.set(0.98, 0.35, 2.15);
    add(new THREE.CylinderGeometry(0.045, 0.05, 0.06, 14), look.skirt ? skin : pants, 0, -0.4, 0, knee);
  }
  add(new THREE.CapsuleGeometry(0.16, 0.12, 6, 14), pants, 0, 0.95, 0).scale.set(1.15, 1, 0.8);
  if (look.skirt) add(new THREE.CylinderGeometry(0.19, 0.27, 0.36, 20), shirt, 0, 0.8, 0);
  else {
    add(new THREE.CylinderGeometry(0.188, 0.188, 0.04, 20), dark, 0, 1.05, 0).scale.set(1.12, 1, 0.8);
    add(new THREE.BoxGeometry(0.05, 0.035, 0.02), matte("#c9a45c", 0.3), 0, 1.05, 0.15);
  }
  // Torso: shirt (or open jacket over the shirt) and the collar.
  add(new THREE.CapsuleGeometry(0.17, 0.3, 8, 18), jacket, 0, 1.25, 0).scale.set(feminine ? 1.0 : 1.18, 1, 0.72);
  if (look.jacket) add(new THREE.BoxGeometry(0.1, 0.42, 0.02), shirt, 0, 1.27, 0.122);
  for (const side of [-1, 1]) add(new THREE.BoxGeometry(0.07, 0.05, 0.03), shirt, side * 0.045, 1.47, 0.07).rotation.z = side * 0.5;
  add(new THREE.CylinderGeometry(0.048, 0.055, 0.1, 12), skin, 0, 1.5, 0);
  // Head on its own pivot (the neck) so it can turn to whoever is talking.
  const head = new THREE.Group(); head.position.y = 1.52; rig.add(head);
  add(new THREE.SphereGeometry(0.13, 32, 24), skin, 0, 0.14, 0, head).scale.set(0.93, 1.1, 1);
  for (const side of [-1, 1]) {
    add(new THREE.SphereGeometry(0.03, 10, 8), skinShade, side * 0.123, 0.14, -0.005, head).scale.set(0.5, 1, 0.8);
    // Eyes and eyebrows sit on the face surface (no bulging), a small rounded nose.
    add(new THREE.SphereGeometry(0.019, 12, 10), whites, side * 0.044, 0.16, 0.115, head).scale.set(1.2, 0.85, 0.45);
    add(new THREE.SphereGeometry(0.0105, 10, 8), dark, side * 0.044, 0.159, 0.121, head);
    add(new THREE.BoxGeometry(0.046, 0.01, 0.01), hair, side * 0.045, 0.192, 0.112, head).rotation.z = side * -0.12;
  }
  add(new THREE.SphereGeometry(0.016, 12, 10), skinShade, 0, 0.128, 0.126, head).scale.set(0.85, 1.1, 0.9);
  add(new THREE.BoxGeometry(0.044, 0.011, 0.01), lips, 0, 0.085, 0.118, head);
  const cap = (r: number) => add(new THREE.SphereGeometry(r, 28, 14, 0, Math.PI * 2, 0, Math.PI / 1.9), hair, 0, 0.16, -0.012, head);
  if (look.hairStyle === "curly") {
    cap(0.158).scale.set(1, 0.88, 1);
    for (let k = 0; k < 7; k++) add(new THREE.SphereGeometry(0.05, 10, 8), hair, Math.cos(k) * 0.11, 0.25 + (k % 2) * 0.03, Math.sin(k) * 0.09 - 0.02, head);
  } else cap(look.hairStyle === "buzz" ? 0.134 : 0.14);
  if (look.hairStyle === "long") {
    add(new THREE.CapsuleGeometry(0.12, 0.22, 6, 14), hair, 0, -0.02, -0.075, head).scale.set(1.08, 1, 0.45);
    for (const side of [-1, 1]) add(new THREE.CapsuleGeometry(0.035, 0.18, 4, 8), hair, side * 0.12, 0.04, 0.0, head);
  }
  if (look.hairStyle === "bun") add(new THREE.SphereGeometry(0.065, 14, 12), hair, 0, 0.3, -0.09, head);
  if (look.hairStyle === "ponytail") add(new THREE.CapsuleGeometry(0.045, 0.2, 4, 10), hair, 0, 0.05, -0.17, head).rotation.x = 0.35;
  if (look.glasses) {
    for (const side of [-1, 1]) add(new THREE.TorusGeometry(0.026, 0.005, 6, 16), dark, side * 0.044, 0.16, 0.128, head);
    add(new THREE.BoxGeometry(0.03, 0.006, 0.006), dark, 0, 0.165, 0.13, head);
  }
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Group(); shoulder.position.set(side * (feminine ? 0.22 : 0.25), 1.4, 0); rig.add(shoulder); shoulders.push(shoulder);
    add(new THREE.SphereGeometry(0.068, 16, 12), jacket, 0, -0.01, 0, shoulder);
    add(new THREE.CapsuleGeometry(0.056, 0.2, 6, 12), jacket, 0, -0.14, 0, shoulder);
    const elbow = new THREE.Group(); elbow.position.y = -0.29; shoulder.add(elbow); elbows.push(elbow);
    add(new THREE.CapsuleGeometry(0.047, 0.16, 6, 12), look.jacket ? jacket : skin, 0, -0.1, 0, elbow);
    if (look.jacket) add(new THREE.CylinderGeometry(0.044, 0.044, 0.03, 10), shirt, 0, -0.2, 0, elbow);
    // Hand: palm and thumb.
    add(new THREE.SphereGeometry(0.045, 12, 10), skin, 0, -0.26, 0.005, elbow).scale.set(0.85, 1.15, 0.7);
    add(new THREE.CapsuleGeometry(0.013, 0.03, 4, 6), skin, side * -0.03, -0.24, 0.03, elbow).rotation.z = side * 0.6;
  }
  // Coffee mug in the right hand (snack bar and sofas).
  const mug = new THREE.Group(); mug.position.set(0, -0.27, 0.07); elbows[1].add(mug);
  add(new THREE.CylinderGeometry(0.045, 0.04, 0.1, 16), matte("#f4f1ec", 0.4), 0, 0, 0, mug);
  add(new THREE.TorusGeometry(0.025, 0.007, 6, 12), matte("#f4f1ec", 0.4), 0.05, 0, 0, mug).rotation.y = Math.PI / 2;
  add(new THREE.CircleGeometry(0.04, 14), matte("#4a2c1a", 0.3), 0, 0.051, 0, mug).rotation.x = -Math.PI / 2;
  mug.visible = false;
  // Pool cue held in the right hand (shown at the pool table).
  const cue = new THREE.Group(); cue.position.set(0, -0.26, 0); elbows[1].add(cue);
  const stick = add(new THREE.CylinderGeometry(0.012, 0.022, 1.3, 8), matte("#c89b62", 0.5), 0, 0, 0.5, cue); stick.rotation.x = Math.PI / 2.2;
  cue.visible = false;
  // Phone in the left hand (owner, 27/10/2026: "um telefone mais bonitinho"): a coloured case, a lit
  // screen seen from both sides, the camera on the back.
  const phone = new THREE.Group(); phone.position.set(0, -0.3, 0.035); phone.rotation.x = -0.25; elbows[0].add(phone);
  const cases = ["#e85d75", "#3d7be0", "#2fae8c", "#f2b134", "#8a5cf6", "#2b2f3a"];
  const caseColour = cases[[...(look.shirt || look.hair)].reduce((h, c) => h + c.charCodeAt(0), 0) % cases.length];
  add(new THREE.BoxGeometry(0.056, 0.108, 0.01), matte(caseColour, 0.35), 0, 0, 0, phone);
  add(new THREE.BoxGeometry(0.046, 0.092, 0.0116), new THREE.MeshStandardMaterial({ color: "#9fd4ff", emissive: "#3a8fd6", emissiveIntensity: 0.9, roughness: 0.2 }), 0, 0.002, 0, phone);
  add(new THREE.BoxGeometry(0.016, 0.016, 0.004), dark, -0.012, 0.038, -0.007, phone);
  phone.visible = false;
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.32, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18 }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.012; group.add(shadow);
  group.scale.setScalar(S);
  return { group, rig, head, hips, knees, shoulders, elbows, mug, cue, phone };
}

/** Price now and change against the previous close (green rising, red falling). */
function quoteOf(chart: AgentChart | undefined) {
  const bars = chart?.bars ?? [];
  const price = chart?.last ?? bars.at(-1)?.close ?? null;
  // Against the previous session's close (27/10/2026: with today's candle drawn, the last bar is today itself → 0%).
  const prev = chart?.prev ?? (chart?.last != null ? bars.at(-1)?.close : bars.at(-2)?.close);
  const change = price !== null && prev ? price / prev - 1 : null;
  return { price, change, color: change === null || Math.abs(change) < 0.0005 ? "#5ee7ff" : change > 0 ? "#3dffa8" : "#ff5d7d" };
}

/** Daily candles of one stock with its header (ticker, price now, change today). */
function drawChart(g: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, title: string, chart: AgentChart | undefined, scale = 1) {
  g.fillStyle = "#06121d"; g.fillRect(x0, y0, w, h);
  const { price, change, color } = quoteOf(chart);
  g.fillStyle = "#e8f6ff"; g.font = `bold ${30 * scale}px sans-serif`; g.textBaseline = "top"; g.textAlign = "left";
  g.fillText(title, x0 + 16 * scale, y0 + 12 * scale);
  if (price !== null) {
    g.fillStyle = color; g.textAlign = "right";
    g.fillText(`${brl(price)}  ${change === null ? "" : `${change >= 0 ? "▲ +" : "▼ "}${(change * 100).toFixed(1)}%`}`, x0 + w - 16 * scale, y0 + 12 * scale);
    g.textAlign = "left";
  }
  const bars = chart?.bars ?? [];
  const top = y0 + 58 * scale, bottom = y0 + h - 14 * scale, left = x0 + 12 * scale, right = x0 + w - 12 * scale;
  g.strokeStyle = "rgba(94,231,255,0.12)"; g.lineWidth = 1;
  for (let i = 0; i <= 4; i++) { const y = top + ((bottom - top) * i) / 4; g.beginPath(); g.moveTo(left, y); g.lineTo(right, y); g.stroke(); }
  if (!bars.length) { g.fillStyle = "#7f93a6"; g.font = `${24 * scale}px sans-serif`; g.fillText("Sem gráfico ainda", left + 8, top + 20 * scale); return; }
  const hi = Math.max(...bars.map((b) => b.high), price ?? 0), lo = Math.min(...bars.map((b) => b.low), price ?? Infinity);
  const yOf = (v: number) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);
  const step = (right - left) / bars.length;
  bars.forEach((b, i) => {
    const cx = left + step * (i + 0.5), up = b.close >= b.open;
    g.strokeStyle = g.fillStyle = up ? "#3dffa8" : "#ff5d7d";
    g.beginPath(); g.moveTo(cx, yOf(b.high)); g.lineTo(cx, yOf(b.low)); g.stroke();
    const y1 = yOf(Math.max(b.open, b.close)), y2 = yOf(Math.min(b.open, b.close));
    g.fillRect(cx - step * 0.32, y1, step * 0.64, Math.max(1.5, y2 - y1));
  });
  if (price !== null) {
    g.setLineDash([6 * scale, 6 * scale]); g.strokeStyle = color; g.beginPath(); g.moveTo(left, yOf(price)); g.lineTo(right, yOf(price)); g.stroke(); g.setLineDash([]);
  }
}

/** A colourful modern wall mural: overlapping circles, arcs, stripes and dots (deterministic). */
/** A framed poster with a short phrase about investing (wall decoration). */
export function posterTexture(title: string, subtitle: string, background: string, accent: string, clean = false) {
  const t = canvasTexture(512, 640), g = t.g;
  g.fillStyle = background; g.fillRect(0, 0, 512, 640);
  if (clean) {
    // Keep the graphic accents in the margins so they never compete with the message.
    g.fillStyle = accent; g.globalAlpha = 0.95;
    g.beginPath(); g.arc(448, 62, 24, 0, Math.PI * 2); g.fill();
    g.fillRect(40, 112, 72, 8); g.globalAlpha = 1;
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#ffffff";
    g.font = "bold 52px sans-serif";
    const words = title.split(" "); let line = ""; const lines: string[] = [];
    for (const word of words) {
      if (g.measureText(`${line} ${word}`).width > 420 && line) { lines.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
    const lineHeight = 66, titleStart = 292 - ((lines.length - 1) * lineHeight) / 2;
    lines.forEach((row, i) => g.fillText(row, 256, titleStart + i * lineHeight));
    g.strokeStyle = accent; g.lineWidth = 4; g.beginPath(); g.moveTo(72, 474); g.lineTo(440, 474); g.stroke();
    g.fillStyle = "rgba(255,255,255,0.85)"; g.font = "26px sans-serif"; g.fillText(subtitle, 256, 526, 420);
    t.texture.needsUpdate = true;
    return t.texture;
  }
  g.fillStyle = accent; g.globalAlpha = 0.85;
  g.beginPath(); g.arc(400, 120, 150, 0, Math.PI * 2); g.fill();
  g.globalAlpha = 0.35; g.beginPath(); g.arc(90, 560, 120, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
  g.strokeStyle = "#ffffff"; g.lineWidth = 6; g.beginPath(); g.moveTo(40, 470); g.lineTo(150, 400); g.lineTo(240, 440); g.lineTo(330, 330); g.lineTo(470, 300); g.stroke();
  g.fillStyle = "#ffffff"; g.font = "bold 58px sans-serif"; g.textBaseline = "top";
  let y = 210, line = "";
  for (const word of title.split(" ")) {
    if (g.measureText(`${line} ${word}`).width > 430 && line) { g.fillText(line, 40, y); y += 64; line = word; } else line = line ? `${line} ${word}` : word;
  }
  g.fillText(line, 40, y);
  g.font = "28px sans-serif"; g.fillStyle = "rgba(255,255,255,0.85)"; g.fillText(subtitle, 40, 560);
  t.texture.needsUpdate = true;
  return t.texture;
}

function muralTexture(seed: number, palette: string[]) {
  const t = canvasTexture(1024, 384), g = t.g;
  let s = seed;
  const rnd = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
  g.fillStyle = "#f6f1ea"; g.fillRect(0, 0, 1024, 384);
  for (let i = 0; i < 9; i++) {
    g.fillStyle = palette[i % palette.length]; g.globalAlpha = 0.9;
    g.beginPath(); g.arc(rnd() * 1024, rnd() * 384, 40 + rnd() * 150, 0, Math.PI * 2); g.fill();
  }
  g.globalAlpha = 1; g.lineWidth = 18;
  for (let i = 0; i < 4; i++) {
    g.strokeStyle = palette[(i + 2) % palette.length];
    g.beginPath(); g.arc(rnd() * 1024, rnd() * 384, 60 + rnd() * 120, rnd() * Math.PI, rnd() * Math.PI + Math.PI); g.stroke();
  }
  g.fillStyle = "#1b1e24";
  for (let i = 0; i < 60; i++) { g.beginPath(); g.arc(rnd() * 1024, rnd() * 384, 4, 0, Math.PI * 2); g.fill(); }
  g.strokeStyle = "#1b1e24"; g.lineWidth = 6;
  for (let i = 0; i < 6; i++) { const x = rnd() * 1024; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 120, 384); g.stroke(); }
  t.texture.needsUpdate = true;
  return t.texture;
}

function canvasTexture(w: number, h: number) {
  const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 4;
  return { canvas, g: canvas.getContext("2d")!, texture };
}

/** Screen of a desk computer: a header bar and lines of text (boss, assistant and reception). */
function drawPc(g: CanvasRenderingContext2D, title: string, accent: string, rows: { text: string; color?: string; bold?: boolean }[]) {
  g.fillStyle = "#0b1622"; g.fillRect(0, 0, 640, 400);
  g.fillStyle = accent; g.fillRect(0, 0, 640, 56);
  g.fillStyle = "#0b1622"; g.font = "bold 30px sans-serif"; g.textBaseline = "middle"; g.textAlign = "left"; g.fillText(title, 20, 29);
  g.textBaseline = "top";
  let y = 74;
  for (const row of rows) {
    if (y > 370) break;
    g.fillStyle = row.color ?? "#e8f6ff"; g.font = `${row.bold ? "bold " : ""}26px sans-serif`;
    let line = "";
    for (const word of row.text.split(" ")) {
      if (g.measureText(`${line} ${word}`).width > 600 && line) { g.fillText(line, 20, y); y += 32; line = word; if (y > 370) break; }
      else line = line ? `${line} ${word}` : word;
    }
    if (y <= 370) { g.fillText(line, 20, y); y += 38; }
  }
}

function drawTv(canvas: HTMLCanvasElement, tv: { headline: { title: string; source: string } | null; lines: [string, string, string][] }) {
  const g = canvas.getContext("2d")!;
  const w = canvas.width, h = canvas.height;
  const grad = g.createLinearGradient(0, 0, w, h); grad.addColorStop(0, "#04203a"); grad.addColorStop(1, "#020a14");
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
  g.textBaseline = "alphabetic"; g.textAlign = "left";
  g.fillStyle = "#e0263c"; g.fillRect(28, 26, 150, 44);
  g.fillStyle = "#fff"; g.font = "bold 28px sans-serif"; g.fillText("AO VIVO", 44, 58);
  g.fillStyle = "#ffc65c"; g.font = "bold 26px sans-serif"; g.fillText(tv.headline?.source ?? "ATLAS", 200, 58);
  g.fillStyle = "#ffffff"; g.font = "bold 46px sans-serif";
  const words = (tv.headline?.title ?? "Sem manchete nova agora.").split(" ");
  let line = "", y = 130;
  for (const word of words) {
    if (g.measureText(`${line} ${word}`).width > w * 0.6 && line) { g.fillText(line, 28, y); line = word; y += 56; if (y > 300) { line += "…"; break; } }
    else line = line ? `${line} ${word}` : word;
  }
  if (y <= 300) g.fillText(line, 28, y);
  const x = w * 0.68;
  g.fillStyle = "rgba(255,255,255,0.06)"; g.fillRect(x - 20, 20, w - x, h - 40);
  tv.lines.forEach(([label, value, color], i) => {
    g.fillStyle = "#a9c0d6"; g.font = "26px sans-serif"; g.fillText(label, x, 76 + i * 78);
    g.fillStyle = color; g.font = "bold 34px sans-serif"; g.fillText(value, x, 114 + i * 78);
  });
}

function plaque(title: string, subtitle: string, className = "plaque") {
  const el = document.createElement("div");
  el.className = className;
  const t = document.createElement("strong"); t.textContent = title; el.appendChild(t);
  if (subtitle) { const s = document.createElement("span"); s.textContent = subtitle; el.appendChild(s); }
  return new CSS2DObject(el);
}

/** Something a resting agent says about its own stock, from the real numbers. */
function chatLine(agent: OfficeAgent) {
  const { change } = quoteOf(agent.chart);
  const lines: string[] = ["Bora mais um café?", "Viu a notícia na TV?"];
  if (change !== null) lines.push(`${agent.ticker} ${change >= 0 ? "subiu" : "caiu"} ${(Math.abs(change) * 100).toFixed(1).replace(".", ",")}% hoje.`);
  if (agent.range && agent.holding === 0) lines.push(`Esperando ${agent.ticker} cair até ${brl(agent.range.buyBelow)}.`);
  if (agent.range && agent.holding > 0) lines.push(SELLS_NEAR_HIGH ? `Segurando ${agent.ticker}: vendo perto de ${brl(agent.range.sellAbove)}.` : `Segurando ${agent.ticker} pelos dividendos.`);
  if (agent.debate) lines.push(agent.debate.summary.replace(/^Decisão: /, "Minha decisão: "));
  return lines[Math.floor(Math.random() * lines.length)];
}

/**
 * Quiet office background while the sound is on (owner, 26/10/2026: "telefone tocando, pessoas
 * conversando baixinho, digitando"): a murmur of voices, bursts of typing and, now and then, a
 * phone ringing far away. Everything is synthesised; returns the function that stops it.
 */
function startAmbience(ctx: AudioContext): () => void {
  const master = ctx.createGain(); master.connect(ctx.destination);
  master.gain.setValueAtTime(0, ctx.currentTime); master.gain.linearRampToValueAtTime(1, ctx.currentTime + 2);
  // Murmur: brown noise in the voice band, its pitch and loudness drifting like distant talk.
  const seconds = 4, data = new Float32Array(ctx.sampleRate * seconds);
  let last = 0;
  for (let i = 0; i < data.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; data[i] = last * 3.5; }
  const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate); buffer.copyToChannel(data, 0);
  const noise = ctx.createBufferSource(); noise.buffer = buffer; noise.loop = true;
  const band = ctx.createBiquadFilter(); band.type = "bandpass"; band.frequency.value = 450; band.Q.value = 1.1;
  const murmur = ctx.createGain(); murmur.gain.value = 0.05;
  const swell = ctx.createOscillator(), swellDepth = ctx.createGain(); swell.frequency.value = 0.3; swellDepth.gain.value = 0.025;
  const syllables = ctx.createOscillator(), syllableDepth = ctx.createGain(); syllables.frequency.value = 3.1; syllableDepth.gain.value = 140;
  swell.connect(swellDepth).connect(murmur.gain); syllables.connect(syllableDepth).connect(band.frequency);
  noise.connect(band).connect(murmur).connect(master);
  noise.start(); swell.start(); syllables.start();
  // Keyboards: short filtered clicks in bursts.
  const clickData = new Float32Array(Math.round(ctx.sampleRate * 0.025));
  for (let i = 0; i < clickData.length; i++) clickData[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.004));
  const clickBuffer = ctx.createBuffer(1, clickData.length, ctx.sampleRate); clickBuffer.copyToChannel(clickData, 0);
  const keys = ctx.createBiquadFilter(); keys.type = "highpass"; keys.frequency.value = 1800; keys.connect(master);
  const timers: number[] = [];
  const later = (fn: () => void, ms: number) => { timers.push(window.setTimeout(fn, ms)); };
  const typing = () => {
    let at = ctx.currentTime + 0.05;
    for (let k = 0, n = 6 + Math.floor(Math.random() * 14); k < n; k++) {
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = clickBuffer; g.gain.value = 0.025 + Math.random() * 0.03;
      src.connect(g).connect(keys); src.start(at); at += 0.07 + Math.random() * 0.12;
    }
    later(typing, 1200 + Math.random() * 3500);
  };
  // A phone in another room: two rings of the 440 + 480 Hz tone, muffled.
  const phone = () => {
    const muffle = ctx.createBiquadFilter(); muffle.type = "lowpass"; muffle.frequency.value = 1400; muffle.connect(master);
    const ring = ctx.createGain(); ring.gain.value = 0; ring.connect(muffle);
    const tones = [440, 480].map((f) => { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(ring); o.start(); return o; });
    const t0 = ctx.currentTime + 0.05;
    for (const start of [0, 2.6]) {
      ring.gain.setValueAtTime(0, t0 + start); ring.gain.linearRampToValueAtTime(0.012, t0 + start + 0.05);
      ring.gain.setValueAtTime(0.012, t0 + start + 1.4); ring.gain.linearRampToValueAtTime(0, t0 + start + 1.5);
    }
    tones.forEach((o) => o.stop(t0 + 4.2));
    later(phone, 45000 + Math.random() * 60000);
  };
  later(typing, 800); later(phone, 15000 + Math.random() * 30000);
  return () => {
    timers.forEach((t) => window.clearTimeout(t));
    master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
    master.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.4);
    window.setTimeout(() => { noise.stop(); swell.stop(); syllables.stop(); master.disconnect(); }, 500);
  };
}

/** Two short tones, like a computer notification. Browsers allow sound only after a click. */
function beep(ctx: AudioContext | null) {
  if (!ctx || ctx.state !== "running") return;
  [0, 0.18].forEach((at) => {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = "square"; osc.frequency.value = 1320;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
    gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.12);
    osc.connect(gain).connect(ctx.destination); osc.start(ctx.currentTime + at); osc.stop(ctx.currentTime + at + 0.14);
  });
}

export function Office3D({ agents, boss, assistantTip, tvHeadline, tvLines, selected, onSelect, meeting = null, buildingLink = true }: {
  agents: OfficeAgent[]; boss: Money;
  /** Shows the button back to the ATLAS building (hidden on the TV broadcast). */
  buildingLink?: boolean;
  /** Latest end-of-day meeting minutes (team_meetings). */
  meeting?: Meeting | null;
  /** What the boss's assistant reports when he walks to the boss (best stock outside the team). */
  assistantTip?: string;
  tvHeadline: { title: string; source: string } | null; tvLines: [string, string, string][];
  selected: string | null; onSelect: (id: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ sync: (agents: OfficeAgent[], selected: string | null, boss: Money, meeting: Meeting | null) => void;
    tv: (h: typeof tvHeadline, l: typeof tvLines) => void; reset: () => void; sound: (on: boolean) => void; tip: (text: string) => void;
    firstPerson: (on: boolean) => void; night: (on: boolean) => void; focus: (id: string | null) => void } | null>(null);
  const [firstPerson, setFirstPerson] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  // Coming in from the map (owner, 10/11/2026): the zoom ends inside the office, filling the window;
  // leaving full screen shows the rest of the page.
  const [expanded, setExpanded] = useState(() => { try { return sessionStorage.getItem("atlas-entering") === String(FLOOR); } catch { return false; } });
  const [night, setNightMode] = useState(() => prefersNight());
  // Clicking a person (owner, 10/11/2026): the camera flies to them and follows, with a card beside them.
  const [focused, setFocused] = useState<string | null>(null);
  const focusRef = useRef<(id: string | null) => void>(setFocused);
  const focusedNow = useRef<string | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const select = useRef(onSelect);
  const [failed, setFailed] = useState(false);
  const [sound, setSound] = useState(() => { try { return localStorage.getItem("atlas-office-sound") !== "off"; } catch { return true; } });
  useEffect(() => { select.current = onSelect; }, [onSelect]);
  useEffect(() => {
    focusedNow.current = focused;
    api.current?.focus(focused);
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.pointerLockElement) setFocused(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focused]);
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === host.current?.parentElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  useEffect(() => {
    if (!expanded) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.pointerLockElement && !focusedNow.current) setExpanded(false); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = overflow; window.removeEventListener("keydown", onKey); };
  }, [expanded]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    const mobile = window.matchMedia("(max-width: 768px), (pointer: coarse)").matches;
    try { renderer = new THREE.WebGLRenderer({ antialias: !mobile, powerPreference: mobile ? "low-power" : "high-performance" }); }
    catch { queueMicrotask(() => setFailed(true)); return; }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1 : 1.25));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // The same softer daylight as the map (owner, 01/11/2026: "a luz da manhã tá muito estourada").
    renderer.toneMappingExposure = 0.85;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = !mobile;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);
    const labels = new CSS2DRenderer();
    labels.domElement.className = "office3d-labels";
    el.appendChild(labels.domElement);
    let audio: AudioContext | null = null, soundOn = true, officeHasStaff = false, stopAmbience: (() => void) | null = null;
    const startAmbienceIfOn = () => { if (soundOn && officeHasStaff && audio?.state === "running" && !stopAmbience) stopAmbience = startAmbience(audio); };
    const unlockAudio = () => { try { audio ??= new AudioContext(); void audio.resume().then(startAmbienceIfOn); } catch { audio = null; } };

    const scene = new THREE.Scene();
    const displayMeshes: THREE.Mesh[] = [];
    let displaysPowered = false;
    const setDisplaysPowered = (on: boolean) => {
      if (displaysPowered === on) return;
      displaysPowered = on;
      for (const display of displayMeshes) (display.material as THREE.MeshBasicMaterial).color.setScalar(on ? 1 : 0);
    };
    const registerDisplay = <T extends THREE.Mesh>(display: T) => {
      displayMeshes.push(display);
      (display.material as THREE.MeshBasicMaterial).color.setScalar(displaysPowered ? 1 : 0);
      return display;
    };
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    // Sky, the tower below this floor and the city around it (sets the background and the fog).
    const surroundings = buildSurroundings(scene, { floor: FLOOR, mobile });
    const camera = new THREE.PerspectiveCamera(34, 1, 0.5, 6000);
    const home = new THREE.Vector3(0, 33, 33);
    camera.position.copy(home);
    const controls = new OrbitControls(camera, labels.domElement);
    controls.target.set(0, 0, 0.3);
    controls.enableDamping = true; controls.dampingFactor = 0.08;
    controls.minDistance = 10; controls.maxDistance = 62;
    controls.minPolarAngle = 0.3; controls.maxPolarAngle = 1.25;
    controls.screenSpacePanning = false;
    // Left drag moves the camera over the floor, middle drag turns it, the wheel zooms (owner's request).
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN };
    controls.touches = { ONE: mobile ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    if (mobile) labels.domElement.style.touchAction = "pan-y";
    controls.zoomToCursor = true;
    // Coming in from the ATLAS map (owner, 01/11/2026: "mostrar a transição da vista externa para o
    // interior"): the camera starts outside the tower, facing this floor, and flies in.
    const entry = { from: new THREE.Vector3(-55, 60, 150), at: -1 };
    try {
      if (sessionStorage.getItem("atlas-entering") === String(FLOOR)) {
        sessionStorage.removeItem("atlas-entering");
        if (!reduced) { entry.at = 0; camera.position.copy(entry.from); controls.maxDistance = Infinity; controls.enabled = false; }
      }
    } catch { /* storage blocked */ }

    const sky = new THREE.HemisphereLight(0xffffff, 0x9c9384, 0.7); scene.add(sky);
    const sun = new THREE.DirectionalLight(0xfff4e6, 1.8);
    scene.environmentIntensity = 0.4;
    sun.position.set(-14, 30, 18); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 22, bottom: -22, near: 1, far: 90 });
    sun.shadow.bias = -0.0004;
    scene.add(sun);
    // The office's own lights (owner, 01/11/2026: "a luz do escritório apaga quando não tem ninguém"):
    // on while anyone is in, off when the last one leaves. At night, with people working, they light
    // the whole floor (owner, 10/11/2026: "se tiver gente trabalhando, é para estar com a luz acesa").
    // See the office lights in the frame loop.
    const officeLight = new THREE.HemisphereLight(0xfff1dc, 0x8a7d6a, 0); scene.add(officeLight);
    const downLight = new THREE.DirectionalLight(0xffe9c8, 0); downLight.position.set(4, 30, 6); scene.add(downLight);
    // Day to night (0 to 1), with a fade both ways (owner, 10/11/2026: "tem que ter uma transição").
    // Night on the map is night here too: softer daylight, the city lit outside the windows.
    const DAY_BG = new THREE.Color(SKY), NIGHT_BG = new THREE.Color(NIGHT_SKY), SUN_DAY = new THREE.Color(0xfff4e6), SUN_NIGHT = new THREE.Color(0x9fb4ff);
    const NIGHT_FADE = 2.5;
    let nightTarget = surroundings.userData.night ? 1 : 0, nightAmount = nightTarget, nightFrom = nightAmount, nightAt = -1, baseSky = sky.intensity;
    const applyOfficeLighting = (k: number) => {
      if (!(scene.background instanceof THREE.Color)) scene.background = new THREE.Color();
      scene.background.lerpColors(DAY_BG, NIGHT_BG, k);
      if (scene.fog instanceof THREE.Fog) scene.fog.color.copy(scene.background);
      applyNight(scene, k);
      baseSky = 0.7 - 0.58 * k;
      sun.intensity = 1.8 - 1.68 * k; sun.color.lerpColors(SUN_DAY, SUN_NIGHT, k);
      scene.environmentIntensity = 0.4 - 0.3 * k;
      renderer.toneMappingExposure = 0.85 - 0.05 * k;
    };
    applyOfficeLighting(nightAmount);
    const setNightTarget = (on: boolean) => {
      const target = on ? 1 : 0;
      if (target === nightTarget) return;
      nightTarget = target; nightFrom = nightAmount; nightAt = reduced ? NIGHT_FADE : 0;
    };
    let lightsOn = 1;
    const lampShades: { mat: THREE.MeshStandardMaterial; base: number }[] = [];

    // Furniture helpers.
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, shadow = true) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mesh.position.set(x, y, z);
      mesh.castShadow = shadow; mesh.receiveShadow = true; scene.add(mesh); return mesh;
    };
    const cyl = (rt: number, rb: number, h: number, x: number, y: number, z: number, m: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, 32), m); mesh.position.set(x, y, z);
      mesh.castShadow = true; mesh.receiveShadow = true; scene.add(mesh); return mesh;
    };
    const white = matte("#eceae6", 0.85), wood = matte("#b98a5a", 0.6), darkWood = matte("#6f4b32", 0.6);
    const metal = new THREE.MeshStandardMaterial({ color: 0x2b2e34, roughness: 0.35, metalness: 0.6 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.25, metalness: 0.8 });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xcfe6f2, transparent: true, opacity: 0.18, roughness: 0.05, metalness: 0, side: THREE.DoubleSide, depthWrite: false });
    // Panes are drawn after everything solid, always in the same order, and never take part in shadows.
    const glassPane = (pane: THREE.Mesh) => { pane.renderOrder = 2; pane.castShadow = false; pane.receiveShadow = false; return pane; };
    const fabric = (c: string) => matte(c, 0.95);

    // Floor: light concrete, carpet under the desks, rugs in the lounges, tiles in the kitchen.
    // Paint (owner, 26/10/2026: "tudo muito branco... moderno e colorido, mas sério"): warm oak floor,
    // deep blue-slate walls, a coloured rug for each area and the coloured council walls.
    const floor = new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(TOWER.width, TOWER.depth, 4), 10), matte("#a07f5f", 0.7));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
    const rug = (w: number, d: number, x: number, z: number, c: string) => {
      const patch = new THREE.Mesh(roundedFloorPatch(TOWER.width, TOWER.depth, 4, x, z, w, d), matte(c, 1));
      patch.rotation.x = -Math.PI / 2; patch.position.y = 0.021; patch.receiveShadow = true; scene.add(patch);
    };
    rug(29, 8.4, -7.75, 0.4, "#2f3b52");
    rug(16, 5.8, -2, 10.4, "#6b3a48");
    rug(16.4, 7.6, 15.8, 10.1, "#c98b5e");
    rug(12, 8, 16.5, 0.4, "#24504c");

    // Walls with The Sims cutaway: `outer` walls drop when the camera is outside them and they
    // face it; interior walls drop whenever they face the camera.
    interface Wall { mesh: THREE.Mesh; center: THREE.Vector3; normal: THREE.Vector3; outer: boolean; full: number; items: THREE.Object3D[]; cut?: boolean }
    const walls: Wall[] = [];
    const wall = (x1: number, z1: number, x2: number, z2: number, h: number, m: THREE.Material, outer: boolean, normal?: V2) => {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const geometry = new THREE.BoxGeometry(len, h, 0.18); geometry.translate(0, h / 2, 0);
      const mesh = new THREE.Mesh(geometry, m); mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.position.set((x1 + x2) / 2, 0, (z1 + z2) / 2); mesh.rotation.y = -Math.atan2(z2 - z1, x2 - x1); scene.add(mesh);
      const n = normal ?? [-(z2 - z1) / len, (x2 - x1) / len];
      const w: Wall = { mesh, center: mesh.position.clone(), normal: new THREE.Vector3(n[0], 0, n[1]), outer, full: h, items: [] };
      walls.push(w); return w;
    };
    const glassWall = (x1: number, z1: number, x2: number, z2: number, h = 2.6) => {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const pane = glassPane(new THREE.Mesh(new THREE.BoxGeometry(len, h, 0.05), glassMat));
      pane.position.set((x1 + x2) / 2, h / 2, (z1 + z2) / 2); pane.rotation.y = -Math.atan2(z2 - z1, x2 - x1); scene.add(pane);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.08), metal);
      frame.position.set(pane.position.x, h, pane.position.z); frame.rotation.y = pane.rotation.y; scene.add(frame);
    };
    const H = 3.4, Hi = 3.0;
    // Only in first person: the ceiling with light panels (they go off with the office's lights).
    const inside = new THREE.Group(); inside.visible = false; scene.add(inside);
    const ceilingPanel = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4dc, emissiveIntensity: 0.9 });
    {
      const ceiling = new THREE.Mesh(new THREE.ShapeGeometry(roundedRect(TOWER.width, TOWER.depth, 4), 10), matte("#e9e6e0", 0.9));
      ceiling.rotation.x = Math.PI / 2; ceiling.position.y = H; inside.add(ceiling);
      const panel = ceilingPanel;
      for (let x = -20; x <= 20; x += 6) for (let z = -10; z <= 10; z += 5) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.03, 0.6), panel); p.position.set(x, H - 0.02, z); inside.add(p);
      }
    }
    const paint = matte("#2e4057", 0.85);
    const backWall = wall(-20, -14, 20, -14, H, paint, true, [0, -1]);
    const leftWall = wall(-24, -10, -24, 10, H, paint, true, [-1, 0]);
    const rightWall = wall(24, -10, 24, 10, H, paint, true, [1, 0]);
    // The tower floor has 4 m rounded corners. Follow that same perimeter with short
    // tangent wall sections so the office edge no longer ends in a sharp right angle.
    const roundedCorner = (cx: number, cz: number, from: number, to: number) => {
      const steps = 8, radius = 4;
      for (let i = 0; i < steps; i++) {
        const a = from + (to - from) * i / steps, b = from + (to - from) * (i + 1) / steps;
        const x1 = cx + Math.cos(a) * radius, z1 = cz + Math.sin(a) * radius;
        const x2 = cx + Math.cos(b) * radius, z2 = cz + Math.sin(b) * radius, mid = (a + b) / 2;
        wall(x1, z1, x2, z2, H, paint, true, [Math.cos(mid), Math.sin(mid)]);
      }
    };
    roundedCorner(20, -10, -Math.PI / 2, 0);
    roundedCorner(20, 10, 0, Math.PI / 2);
    roundedCorner(-20, 10, Math.PI / 2, Math.PI);
    roundedCorner(-20, -10, Math.PI, Math.PI * 1.5);
    // Keep the elevator opening clear; its entrance starts just past the rounded left corner.
    const frontWall = wall(-17, 14, 20, 14, H, paint, true, [0, 1]);
    const accents = ["#f07b2b", "#2f6fd6", "#f2b33d", "#1fa3b8"];
    [-17.33, -10.67, -4, 2.67, 10.67].forEach((x, i) => wall(x, -14, x, -6, Hi, matte(accents[i % accents.length], 0.8), false));
    for (const r of COUNCILS) { glassWall(r.x1 + 0.1, -6, r.door - 0.8, -6); glassWall(r.door + 0.8, -6, r.x2 - 0.1, -6); }
    glassWall(2.77, -6, BOSS_X - 0.8, -6); glassWall(BOSS_X + 0.8, -6, 10.57, -6);
    // Meeting room front: glass with the door, all the way to the side wall (owner, 10/11/2026). The
    // side wall inside the room is solid and carries the whiteboard (see the outside glass below).
    glassWall(10.77, -6, MEETING_DOOR - 0.8, -6); glassWall(MEETING_DOOR + 0.8, -6, 23.9, -6);
    /** The straight stretch of the right wall inside the meeting room (z), kept solid. */
    const meetingSideWall: V2 = [-10, -6.1];

    // Elevator (owner, 01/11/2026: "trocar a porta por um elevador, já que vai ser um prédio"): steel
    // frame and sliding doors in the old doorway, the floor display above, the call buttons beside it
    // and the shaft outside the front wall. They drop with the front wall in the cutaway.
    // It works (owner, 10/11/2026): a glass cab goes up and down the shaft, the doors slide open, and the
    // display and the call button follow it (see the elevator in the frame loop).
    const liftParts = {
      doors: [] as { mesh: THREE.Mesh; x: number; side: number }[],
      cab: new THREE.Group(),
      button: null as THREE.MeshStandardMaterial | null,
      showDisplay: (() => undefined) as (text: string) => void,
    };
    {
      const brushed = new THREE.MeshStandardMaterial({ color: 0xc9cdd2, roughness: 0.28, metalness: 0.85 });
      const x0 = ELEVATOR.x, half = ELEVATOR.width / 2, z = TOWER.depth / 2;
      const parts: THREE.Object3D[] = [];
      for (const x of [x0 - half + 0.15, x0 + half - 0.15]) parts.push(box(0.3, H, 0.24, x, H / 2, z, metal));
      parts.push(box(ELEVATOR.width, H - 2.6, 0.24, x0, 2.6 + (H - 2.6) / 2, z, metal));
      for (const side of [-1, 1]) {
        const door = box(half - 0.32, 2.6, 0.06, x0 + side * (half - 0.3) / 2, 1.3, z - 0.06, brushed);
        liftParts.doors.push({ mesh: door, x: door.position.x, side }); parts.push(door);
      }
      const display = canvasTexture(256, 96);
      liftParts.showDisplay = (text: string) => {
        display.g.fillStyle = "#0b0d10"; display.g.fillRect(0, 0, 256, 96);
        display.g.fillStyle = "#ffb347"; display.g.font = "bold 64px sans-serif"; display.g.textAlign = "center"; display.g.textBaseline = "middle";
        display.g.fillText(text, 128, 50); display.texture.needsUpdate = true;
      };
      liftParts.showDisplay(`${FLOOR}`);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.34), new THREE.MeshBasicMaterial({ map: display.texture, toneMapped: false }));
      screen.position.set(x0, 3.0, z - 0.13); screen.rotation.y = Math.PI; scene.add(screen); parts.push(screen);
      parts.push(box(0.18, 0.42, 0.04, x0 + half + 0.35, 1.2, z - 0.11, brushed));
      const lit = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe2a8, emissiveIntensity: 0.8 });
      liftParts.button = lit;
      for (const y of [1.29, 1.11]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.02, 16), lit); b.rotation.x = Math.PI / 2; b.position.set(x0 + half + 0.35, y, z - 0.14); scene.add(b); parts.push(b); }
      const shaft = shaftGlass(SHAFT(), x0, -0.45, z + ELEVATOR.depth / 2, H + 0.45, ELEVATOR.width + 0.4); scene.add(shaft);
      parts.push(shaft);
      // The elevator stays up when the front wall drops in the cutaway (owner, 10/11/2026: the doors
      // opening and the people getting in must show). It stands in the gap between the rounded corner
      // and the front wall, so it hides nothing.
      // The cab: steel floor, glass sides and back (a panoramic lift), a lit ceiling. It stays out of the
      // cutaway, since it is outside the wall.
      const cab = liftParts.cab, cw = ELEVATOR.width - 0.5, cd = ELEVATOR.depth - 0.5, ch = 2.8;
      const glass = new THREE.MeshPhysicalMaterial({ color: 0xd8f1ff, transparent: true, opacity: 0.22, roughness: 0.05, side: THREE.DoubleSide, depthWrite: false });
      const light = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1cf, emissiveIntensity: 1.1 });
      const piece = (w: number, h: number, d: number, x: number, y: number, zz: number, mat: THREE.Material) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); mesh.position.set(x, y, zz); cab.add(mesh);
        if (mat === glass) mesh.renderOrder = 2; else { mesh.castShadow = true; mesh.receiveShadow = true; }
      };
      piece(cw, 0.1, cd, 0, -0.05, 0, metal);
      piece(cw, 0.08, cd, 0, ch + 0.04, 0, light);
      piece(cw, ch, 0.04, 0, ch / 2, cd / 2, glass);
      for (const sx of [-1, 1]) { piece(0.04, ch, cd, sx * cw / 2, ch / 2, 0, glass); piece(0.08, ch, 0.08, sx * cw / 2, ch / 2, cd / 2, metal); }
      piece(cw, 0.06, 0.06, 0, 1.0, cd / 2 - 0.05, steel); // handrail
      cab.position.set(x0, 0, z + ELEVATOR.depth / 2); scene.add(cab);
    }

    // Room names are painted on each room's own screen or board (no floating signs that turn with the camera).

    // Office chair on casters (owner, 27/10/2026): five-star base with wheels, gas column, padded seat,
    // curved backrest on a support bar. The parts are merged into four shared meshes per material, so
    // sixty chairs stay light to draw.
    const chairGeometry = (() => {
      const piece = (geometry: THREE.BufferGeometry, x: number, y: number, z: number, turn = 0) =>
        geometry.applyMatrix4(new THREE.Matrix4().makeRotationY(turn).setPosition(x, y, z));
      const legs: THREE.BufferGeometry[] = [], wheels: THREE.BufferGeometry[] = [];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        legs.push(piece(new THREE.BoxGeometry(0.05, 0.035, 0.3), Math.sin(a) * 0.15, 0.07, Math.cos(a) * 0.15, a));
        wheels.push(piece(new THREE.SphereGeometry(0.035, 10, 8), Math.sin(a) * 0.29, 0.035, Math.cos(a) * 0.29));
      }
      const back = new THREE.CylinderGeometry(0.42, 0.42, 0.5, 24, 1, true, -0.55, 1.1).applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI).setPosition(0, SEAT_Y + 0.42, 0.13));
      const seat = piece(new THREE.CylinderGeometry(0.29, 0.29, 0.08, 24), 0, SEAT_Y - 0.04, 0).scale(1, 1, 0.95);
      const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts.map((p) => p.index ? p.toNonIndexed() : p))!;
      return {
        metal: merge([...legs, piece(new THREE.CylinderGeometry(0.06, 0.07, 0.06, 14), 0, 0.08, 0)]),
        steel: merge([piece(new THREE.CylinderGeometry(0.028, 0.028, SEAT_Y - 0.17, 12), 0, 0.1 + (SEAT_Y - 0.17) / 2, 0)]),
        black: merge([...wheels, piece(new THREE.CylinderGeometry(0.04, 0.04, 0.14, 12), 0, SEAT_Y - 0.14, 0),
          piece(new THREE.BoxGeometry(0.05, 0.36, 0.04), 0, SEAT_Y + 0.08, -0.26), piece(new THREE.BoxGeometry(0.5, 0.04, 0.06), 0, SEAT_Y + 0.68, -0.29)]),
        cloth: merge([seat, back]),
      };
    })();
    const black = matte("#1b1e24", 0.4), clothOf = new Map<string, THREE.Material>();
    const chair = (x: number, z: number, face: number, color = "#2b2e34") => {
      const g = new THREE.Group();
      if (!clothOf.has(color)) { const m = fabric(color); m.side = THREE.DoubleSide; clothOf.set(color, m); }
      for (const [geometry, material] of [[chairGeometry.metal, metal], [chairGeometry.steel, steel], [chairGeometry.black, black], [chairGeometry.cloth, clothOf.get(color)!]] as const) {
        const m = new THREE.Mesh(geometry, material); m.castShadow = true; m.receiveShadow = true; g.add(m);
      }
      g.position.set(x, 0, z); g.rotation.y = face; scene.add(g);
    };
    const plant = (x: number, z: number, s = 1) => {
      cyl(0.32 * s, 0.26 * s, 0.6 * s, x, 0.3 * s, z, matte("#f4f1ec", 0.6));
      const leaves = matte("#3f8f4a", 0.8);
      for (let i = 0; i < 7; i++) {
        const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.28 * s, 10, 8), leaves);
        leaf.position.set(x + Math.cos(i * 1.3) * 0.22 * s, (0.95 + (i % 3) * 0.28) * s, z + Math.sin(i * 1.3) * 0.22 * s);
        leaf.scale.set(1, 1.3, 1); leaf.castShadow = true; scene.add(leaf);
      }
    };
    const sofa = (w: number, x: number, z: number, face: number, color: string) => {
      const g = new THREE.Group(), m = fabric(color);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(w, 0.45, 0.9), m); seat.position.y = 0.3; g.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(w, 0.55, 0.25), m); back.position.set(0, 0.75, -0.33); g.add(back);
      for (const side of [-1, 1]) { const arm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.55, 0.9), m); arm.position.set(side * (w / 2 - 0.11), 0.48, 0); g.add(arm); }
      g.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true; } });
      g.position.set(x, 0, z); g.rotation.y = face; scene.add(g);
    };
    const pouf = (x: number, z: number, color: string, r = 0.42) => cyl(r, r, 0.45, x, 0.225, z, fabric(color));

    // Desk islands: four desks, two facing two, screens back to back with a low divider and a
    // pendant lamp above. Left monitor = candles, right monitor = price now / beep alert.
    for (const [cx, cz] of ISLANDS) {
      box(4.9, 0.36, 0.05, cx, 1.16, cz, matte("#d7dde3", 0.4));
      cyl(0.04, 0.04, 0.9, cx, 3.0, cz, metal);
      const lamp = box(3.6, 0.08, 0.32, cx, 2.55, cz, matte("#fff6e5", 0.5), false);
      (lamp.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0xffe2a8); (lamp.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.5;
    }
    const desks = DESKS.map((d, i) => {
      const { x, z, dir } = d, [, seatZ] = seatOf(d);
      box(2.4, 0.06, 1.1, x, 0.95, z, white);
      for (const dx of [-1.1, 1.1]) box(0.06, 0.92, 1.0, x + dx, 0.46, z, metal);
      const screens = [-0.55, 0.55].map((dx) => {
        const t = canvasTexture(640, 400);
        box(1.02, 0.66, 0.04, x + dx, 1.55, z - dir * 0.38, metal);
        box(0.06, 0.4, 0.06, x + dx, 1.17, z - dir * 0.4, metal);
        const s = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.6), new THREE.MeshBasicMaterial({ map: t.texture, toneMapped: false }));
        s.position.set(x + dx, 1.55, z - dir * 0.355); s.rotation.y = dir === 1 ? 0 : Math.PI; scene.add(registerDisplay(s));
        return t;
      });
      box(0.6, 0.02, 0.2, x, 0.99, z + dir * 0.15, metal);
      chair(x, seatZ, dir === 1 ? Math.PI : 0, ["#f07b2b", "#2f6fd6", "#22a06b", "#1fa3b8"][i % 4]);
      return { screens, key: "", alertUntil: 0, agent: null as OfficeAgent | null };
    });
    const drawDesk = (i: number, agent: OfficeAgent | null, force = false) => {
      const d = desks[i], [left, right] = d.screens;
      const alert = d.alertUntil > performance.now();
      const key = agent ? `${agent.id}:${agent.chart?.last}:${agent.chart?.bars.length}:${agent.debate?.summary}:${agent.holding}:${alert}` : "free";
      d.agent = agent;
      if (d.key === key && !force) return;
      d.key = key;
      drawChart(left.g, 0, 0, 640, 400, agent ? agent.ticker : "Mesa livre", agent?.chart, 0.9);
      left.texture.needsUpdate = true;
      const g = right.g;
      g.fillStyle = alert ? "#ffc65c" : "#06121d"; g.fillRect(0, 0, 640, 400); g.textBaseline = "top"; g.textAlign = "left";
      if (alert) {
        g.fillStyle = "#1b1206"; g.font = "bold 92px sans-serif"; g.fillText("BIP!", 24, 40);
        g.font = "bold 44px sans-serif"; g.fillText("Hora de trabalhar", 24, 160);
        g.font = "32px sans-serif"; g.fillText(agent ? `${agent.name}, volte ao computador` : "", 24, 230);
      } else if (agent) {
        const { price, change, color } = quoteOf(agent.chart);
        g.fillStyle = "#a9c0d6"; g.font = "26px sans-serif"; g.fillText(`${agent.ticker} agora`, 24, 22);
        g.fillStyle = color; g.font = "bold 84px sans-serif"; g.fillText(price === null ? "—" : brl(price), 24, 58);
        g.font = "bold 40px sans-serif"; g.fillText(change === null ? "" : `${change >= 0 ? "▲ subindo" : "▼ caindo"} ${(Math.abs(change) * 100).toFixed(1)}% hoje`, 24, 156);
        g.fillStyle = "#e8f6ff"; g.font = "bold 30px sans-serif";
        g.fillText(agent.holding > 0 ? `${agent.holding} ações na Genial` : "Ainda sem ações", 24, 236);
        if (agent.debate) { g.fillStyle = "#ffc65c"; g.font = "28px sans-serif"; g.fillText(agent.debate.summary.slice(0, 40), 24, 290); }
      }
      right.texture.needsUpdate = true;
    };

    // Council rooms: oval table, six chairs, specialists, screen with the chart under discussion.
    const rooms = COUNCILS.map((r, roomIndex) => {
      const [tx, tz] = r.table;
      const table = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.07, 48), wood); table.scale.set(2.0, 1, 0.95); table.position.set(tx, 0.95, tz);
      table.castShadow = true; table.receiveShadow = true; scene.add(table);
      cyl(0.18, 0.3, 0.92, tx, 0.46, tz, metal);
      for (let s = 0; s < 5; s++) { const { pos, face } = councilSeat(roomIndex, s); chair(pos[0], pos[1], face, s < 4 ? "#3b3f47" : "#f07b2b"); }
      const screen = canvasTexture(900, 380);
      const cornerRoom = roomIndex === 0;
      // Every council screen hangs on the back wall (owner, 10/11/2026) and has the same size (owner,
      // 03/12/2026). The first room is in the rounded corner: a flat panel stands across part of the
      // curve so its screen sits near the room's middle; the windows behind the panel become wall.
      const tvW = 3.75, tvH = tvW * 380 / 900, tvX = cornerRoom ? -20.25 : tx, tvZ = cornerRoom ? -13.14 : -13.85;
      if (cornerRoom) backWall.items.push(box(4.05, H, 0.12, tvX, H / 2, tvZ - 0.1, paint), box(1.75, H, 0.7, -19.12, H / 2, -13.65, paint));
      const frame = box(tvW + 0.15, tvH + 0.15, 0.08, tvX, 2.25, tvZ, metal);
      const tv = new THREE.Mesh(new THREE.PlaneGeometry(tvW, tvH), new THREE.MeshBasicMaterial({ map: screen.texture, toneMapped: false }));
      tv.position.set(tvX, 2.25, tvZ + 0.05);
      scene.add(registerDisplay(tv));
      backWall.items.push(frame, tv);
      const bubbleEl = document.createElement("div"); bubbleEl.className = "debate-bubble"; bubbleEl.hidden = true;
      const bubble = new CSS2DObject(bubbleEl); bubble.position.set(tx, 2.2, tz + 2.6); scene.add(bubble);
      return { screen, bubbleEl, key: "" };
    });
    const drawRoom = (i: number, agent: OfficeAgent | null) => {
      const room = rooms[i];
      const key = agent ? `${agent.id}:${agent.chart?.last}:${agent.debate?.summary}` : "free";
      if (room.key === key) return;
      room.key = key;
      if (agent) drawChart(room.screen.g, 0, 0, 900, 380, `Conselho ${i + 1} · em análise: ${agent.ticker}`, agent.chart);
      else {
        const g = room.screen.g; g.fillStyle = "#06121d"; g.fillRect(0, 0, 900, 380);
        g.fillStyle = "#4e6478"; g.font = "bold 40px sans-serif"; g.textBaseline = "middle"; g.textAlign = "center"; g.fillText(`Conselho ${i + 1}`, 450, 160);
        g.font = "28px sans-serif"; g.fillText("sala livre · Otimista · Pessimista · Riscos do mundo · Realista", 450, 230); g.textAlign = "left";
      }
      room.screen.texture.needsUpdate = true;
      room.bubbleEl.replaceChildren();
      room.bubbleEl.hidden = !agent?.debate;
      if (!agent?.debate) return;
      // One line: who, the three votes as coloured dots, the decision (details on hover).
      const head = document.createElement("b"); head.textContent = agent.name;
      room.bubbleEl.append(head);
      for (const o of agent.debate.opinions) {
        const dot = document.createElement("span"); dot.className = `vote-dot ${o.vote.toLowerCase()}`; dot.setAttribute("aria-label", `${o.role}: ${VOTE_LABEL[o.vote]}`);
        room.bubbleEl.append(dot);
      }
      const verdict = document.createElement("em"); verdict.textContent = agent.debate.summary.replace(/^Decisão: /, "").replace(/\.$/, ""); room.bubbleEl.append(verdict);
      room.bubbleEl.title = agent.debate.opinions.map((o) => `${o.role} (${VOTE_LABEL[o.vote]}): ${o.text}`).join("\n");
    };

    // The boss's office: desk facing the room, dashboard of the money on the wall behind.
    box(2.6, 0.06, 1.2, BOSS_X, 0.95, -10.6, darkWood);
    for (const dx of [-1.2, 1.2]) box(0.06, 0.92, 1.1, BOSS_X + dx, 0.46, -10.6, metal);
    box(0.9, 0.55, 0.04, BOSS_X, 1.35, -10.2, metal); box(0.06, 0.3, 0.06, BOSS_X, 1.12, -10.18, metal);
    box(0.55, 0.02, 0.18, BOSS_X, 0.99, -10.85, metal); box(0.1, 0.02, 0.14, BOSS_X + 0.42, 0.99, -10.85, metal);
    // The boss's computer (facing him): free money and who gets it now.
    const bossPc = canvasTexture(640, 400);
    const bossPcScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.5), new THREE.MeshBasicMaterial({ map: bossPc.texture, toneMapped: false }));
    bossPcScreen.position.set(BOSS_X, 1.35, -10.225); bossPcScreen.rotation.y = Math.PI; scene.add(registerDisplay(bossPcScreen));
    let bossPcKey = "";
    const drawBossPc = (list: OfficeAgent[], cash: Money) => {
      const key = JSON.stringify([cash, list.map((a) => [a.ticker, a.budget, a.holding])]);
      if (key === bossPcKey) return;
      bossPcKey = key;
      const giving = list.filter((a) => a.budget > 0).sort((a, b) => b.budget - a.budget);
      const holding = list.filter((a) => a.holding > 0);
      drawPc(bossPc.g, "Caixa do Chefe", "#ffc65c", [
        { text: cash ? `Livre na Genial: ${brl(cash.free)}` : "Livre na Genial: —", color: "#3dffa8", bold: true },
        { text: cash ? `Depositado: ${brl(cash.deposited)}` : "" },
        { text: giving.length ? `Liberando: ${giving.slice(0, 3).map((a) => `${a.ticker} ${brl(a.budget)}`).join(" · ")}` : "Ninguém na hora certa de comprar agora.", color: "#ffc65c" },
        { text: holding.length ? `Em carteira: ${holding.map((a) => `${a.holding} ${a.ticker}`).join(", ")}` : "Carteira: nenhuma ação ainda." },
      ]);
      bossPc.texture.needsUpdate = true;
    };
    chair(BOSS_X, -11.6, 0, "#2b2e34");
    sofa(2.0, BOSS_X - 2.3, -7.4, Math.PI, "#8c8274");
    const bossScreen = canvasTexture(1000, 560);
    const bossPanelY = 2.0;
    const bossFrame = box(4.6, 2.6, 0.08, BOSS_X, bossPanelY, -13.85, metal);
    const bossTv = new THREE.Mesh(new THREE.PlaneGeometry(4.45, 2.45), new THREE.MeshBasicMaterial({ map: bossScreen.texture, toneMapped: false }));
    bossTv.position.set(BOSS_X, bossPanelY, -13.8); scene.add(registerDisplay(bossTv));
    backWall.items.push(bossFrame, bossTv);
    let bossKey = "";
    const drawBoss = (list: OfficeAgent[], cash: Money) => {
      const key = JSON.stringify([cash, list.map((a) => [a.name, a.budget, a.holding, a.pnl])]);
      if (key === bossKey) return;
      bossKey = key;
      const g = bossScreen.g;
      g.fillStyle = "#06121d"; g.fillRect(0, 0, 1000, 560); g.textBaseline = "top"; g.textAlign = "left";
      g.fillStyle = "#ffc65c"; g.font = "bold 40px sans-serif"; g.fillText("Painel do Chefe", 30, 22);
      g.fillStyle = "#e8f6ff"; g.font = "30px sans-serif";
      g.fillText(cash ? `Na Genial: ${brl(cash.deposited)} depositados · ${brl(cash.free)} livres` : "Dinheiro na Genial: —", 30, 82);
      g.fillStyle = "#a9c0d6"; g.font = "26px sans-serif"; g.fillText("A equipe: ações na Genial ou quanto o Chefe libera agora", 30, 140);
      list.slice(0, 16).forEach((a, i) => {
        const x = 30 + (i % 2) * 490, y = 180 + Math.floor(i / 2) * 46;
        g.fillStyle = "#e8f6ff"; g.font = "bold 24px sans-serif"; g.fillText(`${a.name} · ${a.ticker}`, x, y);
        g.font = "24px sans-serif"; g.fillStyle = a.holding > 0 ? "#3dffa8" : a.budget > 0 ? "#ffc65c" : "#8ea4ba";
        g.fillText(a.holding > 0 ? `${a.holding} ações · ${signed(a.pnl)}` : a.budget > 0 ? `libera ${brl(a.budget)}` : "aguardando", x + 250, y);
      });
      bossScreen.texture.needsUpdate = true;
    };

    // Snack bar (front right): counter along the right wall with coffee machine and fridges,
    // stools, two high tables, and the pool table next to it.
    // The counter follows the right wall, then turns into the back corner. Keep its front end
    // inside the tower's rounded outline; the former long run and fridge sat beyond the slab.
    box(0.8, 1.05, 5.2, 23.3, 0.52, 8.2, matte("#f07b2b", 0.7));
    box(0.95, 0.06, 5.35, 23.2, 1.07, 8.2, darkWood);
    // Four short tangent sections follow the tower's rounded corner, staying inside its slab.
    for (let i = 0; i < 4; i++) {
      const a = (i + 0.5) * Math.PI / 8, radius = 3.3, length = 1.34;
      const x = 20 + radius * Math.cos(a), z = 10 + radius * Math.sin(a), turn = Math.PI / 2 - a;
      const cabinet = box(length, 1.05, 0.8, x, 0.52, z, matte("#f07b2b", 0.7)); cabinet.rotation.y = turn;
      const top = box(length + 0.15, 0.06, 0.95, x, 1.07, z, darkWood); top.rotation.y = turn;
    }
    box(0.5, 0.7, 0.6, 23.25, 1.45, 7.2, metal); box(0.05, 0.2, 0.35, 22.98, 1.6, 7.2, matte("#ffb24a", 0.4));
    box(0.8, 2.2, 1.0, 23.35, 1.1, 4.8, steel);
    for (const [, z] of BAR_SPOTS) { cyl(0.22, 0.22, 0.05, 21.9, 0.78, z, fabric("#1f2a44")); cyl(0.03, 0.03, 0.76, 21.9, 0.38, z, metal); }
    for (const [x, z] of KITCHEN_TABLES) {
      cyl(0.55, 0.55, 0.05, x, 0.93, z, wood); cyl(0.05, 0.05, 0.91, x, 0.455, z, metal); cyl(0.3, 0.3, 0.03, x, 0.015, z, metal);
      for (const [dx, dz] of KITCHEN_PLACES.slice(0, KITCHEN_CHAIRS)) chair(x + dx, z + dz, Math.atan2(-dx, -dz), "#f07b2b");
    }
    {
      const [px, pz] = POOL_TABLE;
      box(3.2, 0.2, 1.7, px, 0.82, pz, darkWood);
      box(2.9, 0.04, 1.4, px, 0.93, pz, matte("#0f6b4e", 0.95));
      for (const [dx, dz] of [[-1.4, -0.7], [1.4, -0.7], [-1.4, 0.7], [1.4, 0.7]]) box(0.16, 0.74, 0.16, px + dx, 0.37, pz + dz, darkWood);
      const pendant = box(2.6, 0.1, 0.4, px, 2.5, pz, matte("#1b1e24", 0.4), false);
      (pendant.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0x553a12);
    }
    pouf(9.4, 13.2, "#d6336c", 0.5); pouf(14.2, 13.3, "#f2b33d", 0.5); pouf(19.0, 13.3, "#1fa3b8", 0.5);

    // Pool balls: cue ball and seven coloured balls on the felt (table coordinates, metres).
    const FELT = { x: 1.42, z: 0.67 }, BALL_R = 0.045;
    const POCKETS: V2[] = [[-1.45, -0.7], [0, -0.72], [1.45, -0.7], [-1.45, 0.7], [0, 0.72], [1.45, 0.7]];
    const balls = [0xffffff, 0xf2c014, 0x1f5fd6, 0xd62828, 0x6a2c91, 0xf07b2b, 0x1d8a4a, 0x111111].map((color) => {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 16, 12), new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.05 }));
      mesh.castShadow = true; scene.add(mesh);
      return { mesh, x: 0, z: 0, vx: 0, vz: 0, potted: false };
    });
    const rack = () => {
      balls[0].x = -0.8; balls[0].z = 0;
      const spots: V2[] = [[0.55, 0], [0.63, -0.05], [0.63, 0.05], [0.71, -0.1], [0.71, 0], [0.71, 0.1], [0.79, -0.05]];
      balls.forEach((b, k) => { if (k) [b.x, b.z] = spots[k - 1]; b.vx = b.vz = 0; b.potted = false; b.mesh.visible = true; });
    };
    rack();

    // Team meeting room: long table, twelve chairs, the minutes on the wall screen.
    {
      const [mx, mz] = MEETING_TABLE;
      box(10.6, 0.08, 2.2, mx, 0.95, mz, wood);
      for (const dx of [-4.2, 0, 4.2]) box(0.5, 0.9, 0.5, mx + dx, 0.46, mz, metal);
      MEETING_SEATS.forEach(({ pos, face }) => chair(pos[0], pos[1], face, "#3b3f47"));
      chair(BOSS_SEAT[0], BOSS_SEAT[1], Math.PI / 2, "#1f2a44"); chair(SUPERVISOR_SEAT[0], SUPERVISOR_SEAT[1], -Math.PI / 2, "#b8860b");
    }
    const meetingScreen = canvasTexture(1600, 520);
    // Distribute all three frames over the straight wall, with equal inner and outer gaps.
    const meetingArt = { from: 10.67, to: TOWER.width / 2 - 4, width: 4.8, height: 1.75, posterWidth: 1.3, border: 0.12, y: 2.0 };
    const meetingScreenX = (meetingArt.from + meetingArt.to) / 2;
    const meetingArtGap = (meetingArt.to - meetingArt.from - meetingArt.width - 2 * (meetingArt.posterWidth + meetingArt.border)) / 4;
    const meetingPosterOffset = meetingArt.width / 2 + meetingArtGap + (meetingArt.posterWidth + meetingArt.border) / 2;
    const meetingFrame = box(meetingArt.width, meetingArt.height, 0.08, meetingScreenX, meetingArt.y, -13.85, metal);
    const meetingTv = new THREE.Mesh(new THREE.PlaneGeometry(4.65, 1.60), new THREE.MeshBasicMaterial({ map: meetingScreen.texture, toneMapped: false }));
    meetingTv.position.set(meetingScreenX, meetingArt.y, -13.8); scene.add(registerDisplay(meetingTv));
    backWall.items.push(meetingFrame, meetingTv);
    let meetingKey = "";
    // Wraps text into lines of at most `width` pixels; stops at `bottom`. Returns the next y.
    const wrap = (g: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, step: number, bottom: number) => {
      let line = "";
      for (const word of text.split(" ")) {
        if (g.measureText(`${line} ${word}`).width > width && line) { if (y > bottom) return y; g.fillText(line, x, y); y += step; line = word; }
        else line = line ? `${line} ${word}` : word;
      }
      if (line && y <= bottom) { g.fillText(line, x, y); y += step; }
      return y;
    };
    // Summary view: the money at Genial now, then the last minutes (owner: the screen said R$ 100
    // after the deposit, because the minutes are from the day before).
    const drawMeeting = (m: Meeting | null, live: boolean, cash: Money) => {
      const key = JSON.stringify([m?.day, live, cash]);
      if (key === meetingKey) return;
      meetingKey = key;
      const g = meetingScreen.g;
      g.fillStyle = "#06121d"; g.fillRect(0, 0, 1600, 520); g.textBaseline = "top"; g.textAlign = "left";
      g.fillStyle = "#ffc65c"; g.font = "bold 44px sans-serif";
      g.fillText(live ? "SALA DE REUNIÕES · reunião de fim de dia agora" : "SALA DE REUNIÕES · reunião diária às 17h10", 30, 22);
      g.fillStyle = "#3dffa8"; g.font = "bold 30px sans-serif";
      g.fillText(cash ? `Caixa agora na Genial: R$ ${cash.free.toFixed(2).replace(".", ",")} livres de R$ ${cash.deposited.toFixed(2).replace(".", ",")} depositados` : "Caixa agora na Genial: —", 30, 82);
      if (!m) { g.fillStyle = "#8ea4ba"; g.font = "30px sans-serif"; g.fillText("A primeira reunião acontece no fim do próximo pregão.", 30, 140); }
      else {
        g.fillStyle = "#a9c0d6"; g.font = "26px sans-serif"; g.fillText(`Ata da reunião de ${m.day.split("-").reverse().join("/")}:`, 30, 130);
        g.fillStyle = "#e8f6ff"; g.font = "25px sans-serif";
        let y = 170;
        for (const row of [...m.summary.slice(1), ...m.lessons, ...m.suggestions.slice(0, 2)]) y = wrap(g, `• ${row}`, 30, y, 1530, 32, 480) + 6;
      }
      meetingScreen.texture.needsUpdate = true;
    };
    // While an agent speaks in the meeting: its chart on the left, its numbers and what it said on the right.
    const drawMeetingAgent = (agent: OfficeAgent, said: string) => {
      meetingKey = "";
      const g = meetingScreen.g;
      drawChart(g, 0, 0, 980, 520, `${agent.name} · ${agent.ticker}`, agent.chart, 1.1);
      g.fillStyle = "#0b1a28"; g.fillRect(980, 0, 620, 520);
      g.textBaseline = "top"; g.textAlign = "left";
      g.fillStyle = "#ffc65c"; g.font = "bold 34px sans-serif"; g.fillText(companyProfile(agent.ticker).name, 1005, 20);
      const r = agent.range, rows: [string, string][] = [];
      if (r) rows.push(["Mínima 6 meses", brl(r.low)], ["Máxima 6 meses", brl(r.high)], ["Compra até", brl(r.buyBelow)], SELLS_NEAR_HIGH ? ["Vende a partir de", brl(r.sellAbove)] : ["Venda", "não vende: dividendos"]);
      rows.push(["Na Genial", agent.holding > 0 ? `${agent.holding} ações · ${signed(agent.pnl)}` : "sem ações"]);
      rows.forEach(([label, value], i) => {
        g.fillStyle = "#8ea4ba"; g.font = "24px sans-serif"; g.fillText(label, 1005, 72 + i * 40);
        g.fillStyle = "#e8f6ff"; g.font = "bold 24px sans-serif"; g.textAlign = "right"; g.fillText(value, 1580, 72 + i * 40); g.textAlign = "left";
      });
      g.fillStyle = "#ffffff"; g.font = "22px sans-serif";
      wrap(g, `“${said}”`, 1005, 72 + rows.length * 40 + 16, 575, 28, 490);
      meetingScreen.texture.needsUpdate = true;
    };
    drawMeeting(null, false, null);

    // Reception: logo wall, desk with the receptionist, waiting poufs.
    box(7.4, 3, 0.25, -19.5, 1.5, 6.2, matte("#f07b2b", 0.75));
    // Company logo painted on the front of the wall (owner: "só de um lado, como se fosse uma logo"),
    // not a label that turns with the camera.
    {
      const office = officeById("dividendos")!;
      const logo = canvasTexture(2048, 720);
      drawOfficePlaque(logo.g, office);
      logo.texture.needsUpdate = true;
      void document.fonts.ready.then(() => {
        drawOfficePlaque(logo.g, office);
        logo.texture.needsUpdate = true;
      });
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.25), new THREE.MeshBasicMaterial({ map: logo.texture, transparent: true, toneMapped: false }));
      sign.position.set(-19.5, 1.5, 6.328); scene.add(sign);
    }
    box(3.6, 1.05, 0.8, -19.5, 0.52, 9.4, white); box(3.8, 0.06, 0.95, -19.5, 1.07, 9.4, wood);
    // Reception computer (the receptionist also takes care of the team's HR) and the counter decoration.
    box(0.7, 0.44, 0.04, -19.5, 1.42, 9.22, metal); box(0.06, 0.24, 0.06, -19.5, 1.2, 9.24, metal);
    box(0.5, 0.02, 0.16, -19.5, 1.11, 9.0, metal);
    const receptionPc = canvasTexture(640, 400);
    const receptionScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.4), new THREE.MeshBasicMaterial({ map: receptionPc.texture, toneMapped: false }));
    receptionScreen.position.set(-19.5, 1.42, 9.195); receptionScreen.rotation.y = Math.PI; scene.add(registerDisplay(receptionScreen));
    let receptionKey = "";
    const drawReception = (list: OfficeAgent[]) => {
      const count = (zones: OfficeZone[]) => list.filter((a) => zones.includes(a.zone)).length;
      const rows = [
        { text: `Equipe: ${list.length} IAs`, bold: true },
        { text: `No computador: ${count(["DESK"])} · no conselho: ${count(["MEETING"])}`, color: "#5ea8ff" },
        { text: `Descansando: ${count(["COFFEE", "POOL", "OUT"])}`, color: "#a9c0d6" },
        { text: "Reunião de fim de dia: 17h10, com o Chefe e a Supervisora", color: "#ffc65c" },
      ];
      const key = JSON.stringify(rows);
      if (key === receptionKey) return;
      receptionKey = key;
      drawPc(receptionPc.g, "Recepção · RH", "#f07b2b", rows);
      receptionPc.texture.needsUpdate = true;
    };
    // Counter: flowers, a bell, a pen holder, brochures and a welcome plate.
    cyl(0.09, 0.07, 0.24, -20.9, 1.22, 9.55, glassMat);
    for (let k = 0; k < 6; k++) {
      cyl(0.006, 0.006, 0.3, -20.9 + Math.cos(k) * 0.03, 1.4, 9.55 + Math.sin(k) * 0.03, matte("#3f8f4a", 0.8));
      const flower = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), matte(["#d6336c", "#f2b33d", "#ffffff"][k % 3], 0.6));
      flower.position.set(-20.9 + Math.cos(k * 1.1) * 0.07, 1.56 + (k % 2) * 0.04, 9.55 + Math.sin(k * 1.1) * 0.07); scene.add(flower);
    }
    cyl(0.07, 0.08, 0.03, -18.4, 1.115, 9.6, steel); const bell = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), steel); bell.position.set(-18.4, 1.13, 9.6); scene.add(bell);
    cyl(0.04, 0.04, 0.12, -18.9, 1.16, 9.2, metal);
    for (let k = 0; k < 3; k++) cyl(0.006, 0.006, 0.16, -18.9 + (k - 1) * 0.015, 1.25, 9.2, matte(["#2f6fd6", "#d6336c", "#1b1e24"][k], 0.5));
    box(0.24, 0.03, 0.32, -18.0, 1.115, 9.55, matte("#f07b2b", 0.8)); box(0.24, 0.03, 0.32, -17.98, 1.145, 9.53, matte("#2f6fd6", 0.8));
    {
      const welcome = canvasTexture(512, 160), g = welcome.g;
      g.fillStyle = "#1b1e24"; g.fillRect(0, 0, 512, 160); g.fillStyle = "#ffcf8a"; g.font = "bold 56px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText("Bem-vindo", 256, 62); g.font = "30px sans-serif"; g.fillStyle = "#e8f6ff"; g.fillText("DOWN", 256, 118); welcome.texture.needsUpdate = true;
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.16), new THREE.MeshBasicMaterial({ map: welcome.texture }));
      plate.position.set(-19.5, 1.18, 9.79); plate.rotation.x = -0.25; scene.add(plate);
    }
    pouf(-21.8, 12.2, "#1fa3b8"); pouf(-20.6, 12.4, "#f2b33d"); pouf(-17.4, 12.2, "#d6336c");

    // TV lounge: the news TV stands between the sofas, with the screen visible from both sides.
    const tvCanvas = document.createElement("canvas"); tvCanvas.width = 1280; tvCanvas.height = 380;
    const tvTexture = new THREE.CanvasTexture(tvCanvas); tvTexture.colorSpace = THREE.SRGBColorSpace;
    box(5.8, 0.5, 0.6, -2, 0.25, 7.6, darkWood);
    box(5.4, 1.75, 0.08, -2, 1.55, 7.6, metal);
    for (const [z, turn] of [[7.66, 0], [7.54, Math.PI]] as [number, number][]) {
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(5.25, 1.6), new THREE.MeshBasicMaterial({ map: tvTexture, toneMapped: false }));
      screen.position.set(-2, 1.55, z); screen.rotation.y = turn; scene.add(registerDisplay(screen));
    }
    sofa(4.6, -5, 10.6, Math.PI, "#f07b2b"); sofa(4.6, 1.2, 10.6, Math.PI, "#d6336c");
    sofa(2.4, -8.6, 9.4, Math.PI * 0.78, "#1fa3b8"); sofa(2.4, 4.8, 9.4, -Math.PI * 0.78, "#2f6fd6");
    cyl(0.6, 0.6, 0.06, -2, 0.45, 9.0, white); cyl(0.08, 0.14, 0.42, -2, 0.21, 9.0, metal); cyl(0.3, 0.3, 0.03, -2, 0.015, 9.0, metal);
    pouf(-2.9, 12.8, "#f2b33d"); pouf(0.4, 12.8, "#22a06b");

    // Market room and game corner.
    const wallCanvas = canvasTexture(2400, 820);
    // Freestanding chart screen on two legs (owner, 26/10/2026: "a tela separada da parede").
    box(7.4, 2.5, 0.12, 17.3, 1.85, -4.3, metal);
    for (const x of [14.4, 20.2]) { box(0.14, 0.62, 0.14, x, 0.31, -4.3, metal); box(0.5, 0.05, 0.9, x, 0.025, -4.3, metal); }
    const wallScreen = new THREE.Mesh(new THREE.PlaneGeometry(7.25, 2.37), new THREE.MeshBasicMaterial({ map: wallCanvas.texture, toneMapped: false }));
    wallScreen.position.set(17.3, 1.85, -4.23); scene.add(registerDisplay(wallScreen));
    // Sofas around the chart wall, where resting agents sit, chat and look at the charts.
    sofa(4.4, 17.3, 1.4, Math.PI, "#2f6fd6");
    sofa(2.6, 13.6, -1.6, Math.PI / 2, "#1fa3b8"); sofa(2.6, 21.0, -1.6, -Math.PI / 2, "#1fa3b8");
    cyl(0.42, 0.42, 0.06, 17.3, 0.45, -1.2, white); cyl(0.06, 0.1, 0.42, 17.3, 0.21, -1.2, metal);
    // Coffee table: an open laptop with the market and two magazines.
    box(0.36, 0.015, 0.25, 17.15, 0.49, -1.1, metal);
    box(0.36, 0.24, 0.015, 17.15, 0.61, -1.22, metal);
    const laptop = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.21), new THREE.MeshBasicMaterial({ color: 0x0d2a3f })); laptop.position.set(17.15, 0.61, -1.21); scene.add(laptop);
    box(0.22, 0.012, 0.3, 17.55, 0.488, -1.25, matte("#d6336c", 0.9)); box(0.22, 0.012, 0.3, 17.6, 0.5, -1.2, matte("#f2b33d", 0.9));
    // Eight charts at a time, the pages alternating every 10 s (owner, 27/10/2026: sixteen at once did not fit).
    const WALL_PAGE = 8;
    let wallKey = "", wallList: OfficeAgent[] = [], wallPage = 0, wallTimer = 10;
    const drawWall = (list: OfficeAgent[]) => {
      wallList = list;
      const pages = Math.max(1, Math.ceil(list.length / WALL_PAGE)), page = wallPage % pages;
      const key = `${page}:${list.map((a) => `${a.ticker}:${a.chart?.last}:${a.chart?.bars.length}`).join("|")}`;
      if (key === wallKey) return;
      wallKey = key;
      wallCanvas.g.fillStyle = "#010810"; wallCanvas.g.fillRect(0, 0, 2400, 820);
      wallCanvas.g.fillStyle = "#ffc65c"; wallCanvas.g.font = "bold 40px sans-serif"; wallCanvas.g.textBaseline = "middle"; wallCanvas.g.textAlign = "left";
      wallCanvas.g.fillText(`SALA DO MERCADO · ações da equipe${pages > 1 ? ` (${page + 1}/${pages})` : ""}`, 16, 34);
      list.slice(page * WALL_PAGE, (page + 1) * WALL_PAGE).forEach((a, i) =>
        drawChart(wallCanvas.g, 8 + (i % 4) * 598, 68 + Math.floor(i / 4) * 376, 590, 368, `${a.ticker} · ${a.name}`, a.chart, 0.75));
      wallCanvas.texture.needsUpdate = true;
    };

    // Decoration: murals, bookshelves, floor lamps, coffee bar.
    const PALETTE = ["#f07b2b", "#2f6fd6", "#f2b33d", "#d6336c", "#1fa3b8", "#22a06b"];
    const mural = (w: number, h: number, x: number, y: number, z: number, turn: number, seed: number, onWall: { items: THREE.Object3D[] }) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: muralTexture(seed, PALETTE), roughness: 0.9 }));
      m.position.set(x, y, z); m.rotation.y = turn; scene.add(m); onWall.items.push(m);
    };
    mural(9, 2.6, -23.88, 1.7, -0.5, Math.PI / 2, 7, leftWall);
    // Wall decoration (owner, 26/10/2026: "as paredes muito vazias"): posters, frames, a neon sign and
    // the meeting room's whiteboard. Items on a wall hide with it in the cutaway.
    const hang = (texture: THREE.Texture, w: number, h: number, x: number, y: number, z: number, turn: number, onWall: { items: THREE.Object3D[] }) => {
      const g = new THREE.Group();
      const border = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, h + 0.12, 0.04), matte("#1b1e24", 0.5));
      const art = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: texture, roughness: 0.85 }));
      art.position.z = 0.025; g.add(border, art);
      g.position.set(x, y, z); g.rotation.y = turn; scene.add(g); onWall.items.push(g);
    };
    // Front wall, seen from inside (facing the room).
    const frontWallStart = -17, frontWallEnd = 20;
    const frontBayWidth = (frontWallEnd - frontWallStart) / Math.round((frontWallEnd - frontWallStart) / TOWER.bay);
    const frontBayCenter = (x: number) => frontWallStart + (Math.floor((x - frontWallStart) / frontBayWidth) + 0.5) * frontBayWidth;
    // Keep the frames visually centred in the façade panels; perspective makes the
    // full-height window wall read top-heavy at the geometric midpoint.
    // Same height as the meeting room's frames (owner, 10/11/2026: "todos os quadros no mesmo nível").
    const posterY = meetingArt.y;
    hang(posterTexture("Compre na baixa, venda na alta", "regra nº 1 do ATLAS", "#1f3b5c", "#f07b2b"), 1.4, 1.75, -10.2, posterY, 13.86, Math.PI, frontWall);
    hang(muralTexture(55, PALETTE), 5.6, 1.1, -2, 2.6, 13.86, Math.PI, frontWall);
    hang(posterTexture("Paciência também é estratégia", "esperar a virada", "#22503f", "#f2b33d", true), 1.4, 1.75, frontBayCenter(6.4), posterY, 13.86, Math.PI, frontWall);
    hang(posterTexture("Nunca vender com prejuízo", "só com lucro", "#5a2340", "#1fa3b8"), 1.4, 1.75, frontBayCenter(18.9), posterY, 13.86, Math.PI, frontWall);
    // Keep the snack-bar artwork and lettering on one visual centreline, with breathing room
    // below the ceiling and a full metre between their outer edges.
    const snackWall = { signX: 12.45, y: 2.05, signWidth: 3.4 };
    {
      const neon = canvasTexture(1024, 256), g = neon.g;
      g.fillStyle = "#14161b"; g.fillRect(0, 0, 1024, 256);
      g.shadowColor = "#ff9a3c"; g.shadowBlur = 40; g.fillStyle = "#ffcf8a"; g.font = "bold 150px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText("LANCHONETE", 512, 136); neon.texture.needsUpdate = true;
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(snackWall.signWidth, 0.85), new THREE.MeshBasicMaterial({ map: neon.texture, toneMapped: false }));
      sign.position.set(snackWall.signX, snackWall.y, 13.88); sign.rotation.y = Math.PI; scene.add(sign); frontWall.items.push(sign);
    }
    // Reception and the left wall by the entrance.
    hang(muralTexture(71, PALETTE), 2.2, 1.3, -23.86, posterY, 8.3, Math.PI / 2, leftWall);
    // Where the first council room's screen used to hang: a frame, with a plant beside it (see PLANTS).
    hang(posterTexture("Disciplina vence o medo", "decidir com calma", "#33415c", "#f2b33d"), 1.3, 1.75, -23.86, posterY, -9.0, Math.PI / 2, leftWall);
    // Meeting room: posters beside the screen and the whiteboard with the team's goals.
    hang(posterTexture("Risco controlado", "conselho antes de comprar", "#2e4057", "#22a06b"), meetingArt.posterWidth, meetingArt.height - meetingArt.border, meetingScreenX - meetingPosterOffset, meetingArt.y, -13.86, 0, backWall);
    hang(posterTexture("Lucro com disciplina", "dados, não palpites", "#3b2a55", "#f07b2b"), meetingArt.posterWidth, meetingArt.height - meetingArt.border, meetingScreenX + meetingPosterOffset, meetingArt.y, -13.86, 0, backWall);
    {
      const board = canvasTexture(1024, 560), g = board.g;
      g.fillStyle = "#fbfbf8"; g.fillRect(0, 0, 1024, 560); g.textBaseline = "top";
      g.fillStyle = "#2f6fd6"; g.font = "bold 56px sans-serif"; g.fillText("Metas do ATLAS", 40, 30);
      g.fillStyle = "#1b1e24"; g.font = "40px sans-serif";
      ["1. Comprar perto da mínima de 6 meses", "2. Depois de queda grande, esperar virar", "3. Vender perto da máxima, com lucro", "4. Ganhar do CDI"].forEach((line, i) => g.fillText(line, 50, 130 + i * 90));
      g.strokeStyle = "#d6336c"; g.lineWidth = 6; g.beginPath(); g.arc(880, 470, 50, 0, Math.PI * 1.7); g.stroke();
      board.texture.needsUpdate = true;
      // Centred on the meeting room's solid side wall, facing into the room, level with the other frames.
      hang(board.texture, 2.6, 1.42, 23.86, posterY, (meetingSideWall[0] + meetingSideWall[1]) / 2, -Math.PI / 2, rightWall);
    }
    const bookshelf = (x: number, z: number, turn: number) => {
      const g = new THREE.Group();
      const part = (w: number, h: number, d: number, x: number, y: number, z: number) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), darkWood); m.position.set(x, y, z); g.add(m);
      };
      part(2.4, 2.2, 0.04, 0, 1.1, -0.2);
      for (const x of [-1.18, 1.18]) part(0.05, 2.2, 0.45, x, 1.1, 0);
      for (let row = 0; row <= 4; row++) part(2.4, 0.04, 0.45, 0, 0.1 + row * 0.5, 0);
      for (let row = 0; row < 4; row++) for (let b = 0; b < 9; b++) {
        if ((row * 7 + b * 3) % 5 === 0) continue;
        const book = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.36 + ((b * 13) % 5) * 0.03, 0.3), matte(PALETTE[(row + b) % PALETTE.length], 0.8));
        book.position.set(-1.0 + b * 0.24, 0.32 + row * 0.5, 0.0); g.add(book);
      }
      g.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true; } });
      g.position.set(x, 0, z); g.rotation.y = turn; scene.add(g);
    };
    bookshelf(-23.4, -4.2, Math.PI / 2); bookshelf(-23.4, 3.4, Math.PI / 2); bookshelf(23.4, -0.5, -Math.PI / 2);
    // Fit the artwork between the bookshelf (ending at z=0.7) and fridge (starting at
    // z=4.3), with 0.4 m clear on either side and its original aspect ratio preserved.
    mural(2.8, 2.8 * 2.2 / 4.2, 23.88, 1.9, (0.7 + 4.3) / 2, -Math.PI / 2, 21, rightWall);
    const floorLamp = (x: number, z: number) => {
      cyl(0.03, 0.03, 1.9, x, 0.95, z, metal); cyl(0.22, 0.22, 0.04, x, 0.02, z, metal);
      const shade = cyl(0.28, 0.36, 0.4, x, 2.0, z, matte("#fff6e5", 0.6));
      (shade.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0xffe2a8); (shade.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.6;
      lampShades.push({ mat: shade.material as THREE.MeshStandardMaterial, base: 0.6 });
    };
    for (const [x, z] of FLOOR_LAMPS) floorLamp(x, z);
    for (const [x, z, size] of PLANTS) plant(x, z, size);
    // Market room: side tables with lamps by the sofa, big plants in the corners, a water cooler
    // and a wall clock.
    for (const x of [14.75, 19.85]) {
      cyl(0.28, 0.28, 0.04, x, 0.55, 1.5, darkWood); cyl(0.04, 0.04, 0.53, x, 0.27, 1.5, metal);
      cyl(0.06, 0.08, 0.22, x, 0.68, 1.5, matte("#2b2e34", 0.4));
      const shade = cyl(0.13, 0.17, 0.2, x, 0.88, 1.5, matte("#fff6e5", 0.6));
      (shade.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0xffe2a8); (shade.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.5;
      lampShades.push({ mat: shade.material as THREE.MeshStandardMaterial, base: 0.5 });
    }
    box(0.4, 1.0, 0.4, 23.4, 0.5, -2.6, white); cyl(0.17, 0.17, 0.42, 23.4, 1.22, -2.6, matte("#9fd3f0", 0.1));
    {
      const clock = canvasTexture(256, 256), g = clock.g;
      g.fillStyle = "#f6f1ea"; g.beginPath(); g.arc(128, 128, 120, 0, Math.PI * 2); g.fill();
      g.strokeStyle = "#1b1e24"; g.lineWidth = 10; g.stroke();
      for (let h = 0; h < 12; h++) { const a = (h / 12) * Math.PI * 2; g.fillStyle = "#1b1e24"; g.fillRect(128 + Math.sin(a) * 96 - 4, 128 - Math.cos(a) * 96 - 4, 8, 8); }
      g.lineWidth = 8; g.beginPath(); g.moveTo(128, 128); g.lineTo(128, 60); g.stroke();
      g.lineWidth = 6; g.beginPath(); g.moveTo(128, 128); g.lineTo(180, 128); g.stroke();
      clock.texture.needsUpdate = true;
      const face = new THREE.Mesh(new THREE.CircleGeometry(0.45, 32), new THREE.MeshBasicMaterial({ map: clock.texture }));
      face.position.set(23.87, 2.45, -2.6); face.rotation.y = -Math.PI / 2; scene.add(face); rightWall.items.push(face);
    }
    // Coffee bar extras: menu board and a fruit bowl.
    const menu = canvasTexture(512, 256);
    menu.g.fillStyle = "#1b1e24"; menu.g.fillRect(0, 0, 512, 256); menu.g.fillStyle = "#ffc65c"; menu.g.font = "bold 36px sans-serif";
    menu.g.textAlign = "center"; menu.g.textBaseline = "middle";
    menu.g.fillText("LANCHONETE ATLAS", 256, 52); menu.g.fillStyle = "#e8f6ff"; menu.g.font = "30px sans-serif";
    ["espresso · pão de queijo", "cappuccino · sanduíche", "suco · salada de frutas"].forEach((line, i) => menu.g.fillText(line, 256, 116 + i * 44));
    menu.texture.needsUpdate = true;
    const menuBoard = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), new THREE.MeshBasicMaterial({ map: menu.texture }));
    // Centre over the straight counter wall, stopping before the rounded corner at z=10.
    menuBoard.position.set(23.88, (1.1 + H) / 2, (5.6 + 10) / 2); menuBoard.rotation.y = -Math.PI / 2; scene.add(menuBoard); rightWall.items.push(menuBoard);
    cyl(0.25, 0.15, 0.12, 23.2, 1.16, 9.8, matte("#f4f1ec", 0.4));
    [0xff5d4d, 0xffc65c, 0x7ed957].forEach((c, i) => {
      const fruit = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), matte(c, 0.5)); fruit.position.set(23.15 + (i % 2) * 0.06, 1.26, 9.7 + i * 0.09); scene.add(fruit);
    });

    // Glass outside walls (owner, 01/11/2026: the office is a floor of the ATLAS tower, "tem que ter
    // vidro"): floor-to-ceiling glass in the façade's bays (core/building.ts), on a low kerb and under
    // a thin head, as the tower's glass floors. The wall stays solid only right behind what hangs on
    // it or tall furniture against it; the rest is glass. Glass and frames are children of the wall,
    // so they drop with it in the cutaway.
    {
      const blockers = scene.children.filter((o) => o !== surroundings && o !== inside && o !== floor && !walls.some((w) => w.mesh === o))
        .map((o) => new THREE.Box3().setFromObject(o)).filter((b) => !b.isEmpty() && b.max.y > 1.5);
      const corner = new THREE.Vector3();
      // The back wall stays solid (owner, 01/11/2026: "pode tirar as janelas desta parede, mas sem mudar isso no mapa").
      for (const w of walls.filter((x) => x.outer && x !== backWall)) {
        const geometry = w.mesh.geometry as THREE.BoxGeometry, { width: len, height: h } = geometry.parameters;
        w.mesh.updateMatrixWorld(true);
        const toWall = w.mesh.matrixWorld.clone().invert();
        const along = (b: THREE.Box3) => {
          let lo = Infinity, hi = -Infinity, zlo = Infinity, zhi = -Infinity;
          for (let i = 0; i < 8; i++) {
            corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(toWall);
            lo = Math.min(lo, corner.x); hi = Math.max(hi, corner.x); zlo = Math.min(zlo, corner.z); zhi = Math.max(zhi, corner.z);
          }
          return { lo, hi, gap: zlo > 0 ? zlo : zhi < 0 ? -zhi : 0 };
        };
        const blocked: [number, number][] = w.items.map((item) => { const a = along(new THREE.Box3().setFromObject(item)); return [a.lo, a.hi]; });
        // Tall furniture against the wall (bookshelves); merged or room-sized meshes are skipped.
        for (const b of blockers) { const a = along(b); if (a.gap < 0.9 && a.hi - a.lo < 6 && a.hi > -len / 2 && a.lo < len / 2) blocked.push([a.lo, a.hi]); }
        // The meeting room's side wall is solid all along (owner, 10/11/2026: "esses dois vidrões têm que ser parede").
        if (w === rightWall) blocked.push(meetingSideWall);
        const solid: THREE.BufferGeometry[] = [], panes: THREE.BufferGeometry[] = [], frames: THREE.BufferGeometry[] = [];
        const part = (list: THREE.BufferGeometry[], bw: number, bh: number, d: number, x: number, y: number) => list.push(new THREE.BoxGeometry(bw, bh, d).translate(x, y, 0));
        const kerb = OFFICE_GLASS.from, head = h - OFFICE_GLASS.head, glassH = head - kerb, glassY = (kerb + head) / 2;
        for (const piece of wallSegments(len, blocked)) {
          const bw = piece.to - piece.from, cx = (piece.from + piece.to) / 2;
          if (!piece.glass) { part(solid, bw, h, 0.18, cx, h / 2); continue; }
          part(solid, bw, kerb, 0.18, cx, kerb / 2);
          part(solid, bw, h - head, 0.18, cx, (head + h) / 2);
          part(panes, bw - 0.1, glassH, 0.04, cx, glassY);
          for (const edge of [piece.from + 0.04, piece.to - 0.04]) part(frames, 0.08, glassH, 0.2, edge, glassY);
        }
        if (panes.length) {
          geometry.dispose();
          w.mesh.geometry = mergeGeometries(solid);
          const pane = glassPane(new THREE.Mesh(mergeGeometries(panes), glassMat)), frame = new THREE.Mesh(mergeGeometries(frames), metal);
          frame.castShadow = true; w.mesh.add(pane, frame);
        }
        [...solid, ...panes, ...frames].forEach((g) => g.dispose());
      }
    }

    // Staff: specialists in every council room, the boss, the receptionist, the supervisor.
    const staff: { person: Person; pose: Pose; phase: number; away?: boolean }[] = [];
    const STAFF_LOOKS: PersonLook[] = [
      { presentation: "feminine", skin: "#e2b08c", hair: "#2a1b12", hairStyle: "long", shirt: "", pants: "#2b2f3a" },
      { presentation: "masculine", skin: "#a8724f", hair: "#151010", hairStyle: "short", shirt: "", pants: "#30343c" },
      { presentation: "feminine", skin: "#f0c9a8", hair: "#6b3a1e", hairStyle: "bun", shirt: "", pants: "#2b2f3a" },
    ];
    // Specialists per room, in the order Otimista, Pessimista, Riscos do mundo, Realista (shirt colours).
    const councilBubbles: HTMLDivElement[][] = COUNCILS.map(() => []);
    // Owner, 27/10/2026: outside working hours the analysts are free like everyone else (all of them may
    // leave at once) and are back at 09:30, before the open. Only the boss works all the time.
    // Sometimes one stays behind on the phone in a corner of the room (owner, 27/10/2026).
    type Analyst = { member: (typeof staff)[number]; room: number; seat: number; state: "seat" | "going" | "out" | "back"; path: V2[]; timer: number; spot: number; corner: boolean };
    const analysts: Analyst[] = [];
    COUNCILS.forEach((_, roomIndex) => SPECIALIST_SHIRTS.forEach((shirt, s) => {
      const person = makePerson({ ...STAFF_LOOKS[(s + roomIndex) % 3], shirt });
      const { pos, face } = councilSeat(roomIndex, s);
      person.group.position.set(pos[0], 0, pos[1]); person.group.rotation.y = face; scene.add(person.group);
      const member = { person, pose: "talk" as Pose, phase: roomIndex * 2 + s };
      staff.push(member);
      analysts.push({ member, room: roomIndex, seat: s, state: "seat", path: [], timer: 30 + Math.random() * 200, spot: -1, corner: false });
      const el = document.createElement("div"); el.className = "speech-bubble council"; el.hidden = true;
      const o = new CSS2DObject(el); o.position.set(0, 2.3, 0); person.rig.add(o); councilBubbles[roomIndex].push(el);
    }));
    // Out of the room: behind the chairs, round the right end of the table, through the door.
    const roomExit = (room: number, seat: number): V2[] => {
      const [tx] = COUNCILS[room].table, { pos } = councilSeat(room, seat), door = COUNCILS[room].door, end = tx + 2.75;
      return [[pos[0], -12.6], [end, -12.6], [end, -8.0], [door, -8.0], [door, -7.2], [door, CORRIDOR_Z]];
    };
    const takenSpots = new Set<number>();
    // From the chair to the back-right corner of the room (the plant is in the left one), behind the
    // other chairs; null when anything stands there.
    const toCorner = (room: number, seat: number): V2[] | null => {
      const { pos } = councilSeat(room, seat), x = COUNCILS[room].x2 - 0.75;
      return nav.blocks(x, -13.3, 0.3) || nav.blocks(x, -12.6, 0.3) ? null : [[pos[0], -12.6], [x, -12.6], [x, -13.3]];
    };
    const SPEAKER: Record<string, number> = { Otimista: 0, Pessimista: 1, "Riscos do mundo": 2, Realista: 3 };
    const roomTalk = COUNCILS.map(() => ({ agentId: "", turn: 0, timer: 0 }));
    let roomAgents: (OfficeAgent | null)[] = COUNCILS.map(() => null);
    // Staff show only the name; the role appears when the mouse is over it (owner, 26/10/2026).
    const tagged = (person: Person, title: string, subtitle = "") => {
      const tag = plaque(title, subtitle, "plaque staff-plate"); tag.position.set(0, 2.05, 0); person.rig.add(tag);
      tag.element.title = subtitle ? `${title}: ${subtitle}` : title; return tag;
    };
    const bossPerson = makePerson({ presentation: "masculine", skin: "#d9a07a", hair: "#9a9a9a", hairStyle: "short", shirt: "#f4f4f4", pants: "#1b1e24", jacket: "#1f2a44", glasses: true });
    bossPerson.group.position.set(BOSS_X, 0, -11.6); scene.add(bossPerson.group);
    const bossTag = tagged(bossPerson, "Chefe", "cuida do dinheiro");
    const bossStaff: { person: Person; pose: Pose; phase: number } = { person: bossPerson, pose: "type", phase: 7 };
    staff.push(bossStaff);
    const BOSS_DESK: V2 = [BOSS_X, -11.6];
    // Boss and supervisor walk to the meeting room after the close and back when it ends.
    const toMeeting = (from: V2, seat: V2): V2[] => [[from[0], -7.2], [from[0], CORRIDOR_Z], [MEETING_DOOR, CORRIDOR_Z], [MEETING_DOOR, -7.2], [seat[0], -7.2], seat];
    const fromMeeting = (seat: V2, to: V2): V2[] => [[seat[0], -7.2], [MEETING_DOOR, -7.2], [MEETING_DOOR, CORRIDOR_Z], [to[0], CORRIDOR_Z], [to[0], -7.2], to];
    let bossState: "desk" | "going" | "meeting" | "back" | "player" = "desk", supState: "patrol" | "going" | "meeting" = "patrol";
    const bossPath: V2[] = [];
    // The boss's assistant watches stocks outside the team (the list under the office).
    box(1.3, 0.06, 0.7, BOSS_X + 2.8, 0.95, -8.4, white); box(0.6, 0.4, 0.04, BOSS_X + 2.8, 1.25, -8.7, metal);
    for (const dx of [-0.6, 0.6]) box(0.06, 0.92, 0.62, BOSS_X + 2.8 + dx, 0.46, -8.4, metal);
    box(0.45, 0.02, 0.15, BOSS_X + 2.8, 0.99, -8.2, metal);
    // The assistant's computer (facing him): his search for good stocks outside the team.
    const assistantPc = canvasTexture(640, 400);
    const assistantScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.36), new THREE.MeshBasicMaterial({ map: assistantPc.texture, toneMapped: false }));
    assistantScreen.position.set(BOSS_X + 2.8, 1.25, -8.675); scene.add(registerDisplay(assistantScreen));
    const drawAssistantPc = (text: string) => {
      drawPc(assistantPc.g, "Pesquisa de ações", "#5c6bc0", [
        { text: "Vigiando ~30 ações de fora do time", color: "#a9c0d6" },
        { text: "Descarta: prejuízo, ações que desabaram e histórico ruim na mínima", color: "#8ea4ba" },
        { text: `Hoje: ${text}`, color: "#ffc65c", bold: true },
      ]);
      assistantPc.texture.needsUpdate = true;
    };
    const assistant = makePerson({ presentation: "masculine", skin: "#c68863", hair: "#2b1a12", hairStyle: "curly", shirt: "#5c6bc0", pants: "#2d3142" });
    const ASSIST_DESK: V2 = [BOSS_X + 2.8, -7.6];
    assistant.group.position.set(ASSIST_DESK[0], 0, ASSIST_DESK[1]); assistant.group.rotation.y = Math.PI; scene.add(assistant.group);
    chair(BOSS_X + 2.8, -7.6, Math.PI, "#5c6bc0"); tagged(assistant, "Assistente", "vigia outras ações");
    const bubbleFor = (p: Person, y = 2.75) => {
      const el = document.createElement("div"); el.className = "speech-bubble"; el.hidden = true;
      const o = new CSS2DObject(el); o.position.set(0, y, 0); p.rig.add(o); return el;
    };
    const show = (el: HTMLDivElement, text: string, seconds: number, className = "speech-bubble") => {
      el.className = className; el.textContent = text; el.hidden = false;
      window.setTimeout(() => { if (el.textContent === text) el.hidden = true; }, seconds * 1000);
    };
    const assistantBubble = bubbleFor(assistant), bossBubble = bubbleFor(bossPerson, 2.6);
    // Every minute or so the assistant walks to the boss, reports, and goes back to his desk.
    let assistState: "desk" | "going" | "talking" | "back" = "desk", assistTimer = 15;
    let tip = "Hoje nenhuma ação de fora do time está boa para comprar.";
    drawAssistantPc(tip);
    const assistPath: V2[] = [];
    const receptionist = makePerson({ presentation: "feminine", skin: "#c68f6a", hair: "#1a120d", hairStyle: "ponytail", shirt: "#ffffff", pants: "#2b2f3a" });
    receptionist.group.position.set(-19.5, 0, 8.3); scene.add(receptionist.group);
    chair(-19.5, 8.3, 0, "#f07b2b"); tagged(receptionist, "Recepcionista");
    staff.push({ person: receptionist, pose: "type", phase: 9 });
    const supervisor = makePerson({ presentation: "feminine", skin: "#8d5a3b", hair: "#120c08", hairStyle: "bun", shirt: "#ffc65c", pants: "#2d3142" });
    scene.add(supervisor.group);
    tagged(supervisor, "Supervisora", "acompanha a equipe");
    const supBubbleEl = document.createElement("div"); supBubbleEl.className = "speech-bubble"; supBubbleEl.hidden = true;
    const supBubble = new CSS2DObject(supBubbleEl); supBubble.position.set(0, 2.75, 0); supervisor.rig.add(supBubble);
    // Patrol: past every desk (stopping to check), the council corridor and the lounges.
    const deskStop = (i: number) => { const d = DESKS[i], [x, z] = seatOf(d); return { at: [x, z + d.dir * 0.95] as V2, face: d.dir === 1 ? Math.PI : 0, wait: 3, desk: i }; };
    const byX = (dir: number, sign: number) => DESKS.map((d, i) => ({ d, i })).filter(({ d }) => d.dir === dir).sort((a, b) => sign * (a.d.x - b.d.x)).map(({ i }) => deskStop(i));
    const patrol: { at: V2; face?: number; wait?: number; desk?: number }[] = [
      { at: [-22.4, -4.2] }, { at: [-22.4, -2.1] }, ...byX(-1, 1), { at: [7.6, -2.1] }, { at: [7.6, 2.9] }, ...byX(1, -1),
      { at: [-22.4, 2.9] }, { at: [-22.4, -4.6] }, { at: [8.6, -4.6] }, { at: [8.6, -4.2], wait: 2 },
    ];
    let patrolIndex = 0, patrolWait = 0, supTalkUntil = 0;
    const supPath: V2[] = [];
    supervisor.group.position.set(-22.4, 0, -4.2);
    const say = (text: string, seconds = 4) => { supBubbleEl.textContent = text; supBubbleEl.hidden = false; supTalkUntil = performance.now() + seconds * 1000; };

    // Agents.
    const people = new Map<string, Walker>();
    const pickables: THREE.Object3D[] = [];
    const obstacles = officeObstacles();
    const nav = new NavGrid([-24, -14, 24, 14], obstacles, 0.4, 0.32, 4);
    // Break spots clear of furniture, plants and lamps (after the grid exists: 28/10/2026 the office
    // crashed on load when this ran before it).
    const breakSpots = BREAK_SPOTS.map(([pos], i) => (nav.blocks(pos[0], pos[1], 0.35) ? -1 : i)).filter((i) => i >= 0);
    const deskOf = new Map<string, number>();

    const setTarget = (r: Walker, slot: Slot, key: string, instant: boolean) => {
      if (r.key === key) return;
      r.key = key;
      if (instant || !r.slot) {
        r.slot = slot; r.path = [];
        r.group.position.set(slot.pos[0], 0, slot.pos[1]); r.group.rotation.y = slot.face;
        return;
      }
      // Around the furniture to the spot in front of the seat, then the last step to sit down.
      const approach = slot.route.at(-1) ?? slot.pos;
      const way = nav.path([r.group.position.x, r.group.position.z], approach);
      r.path = way ? [...way, slot.pos] : [...[...r.slot.route].reverse(), ...slot.route, slot.pos];
      r.slot = slot;
    };

    const callToWork = (r: Walker, agent: OfficeAgent, desk: number) => {
      // The computer beeps and flashes, a bubble over the agent, and the supervisor calls them.
      desks[desk].alertUntil = performance.now() + 5000;
      drawDesk(desk, agent, true);
      window.setTimeout(() => drawDesk(desk, desks[desk].agent, true), 5200);
      show(r.bubbleEl, agent.zone === "MEETING" ? "Reunião do conselho" : "Hora de trabalhar", 5, "speech-bubble beep");
      say(`${agent.name}, sua vez: ${agent.zone === "MEETING" ? "conselho" : "computador"}!`);
      if (soundOn && officeHasStaff) beep(audio);
    };

    const occupied: Record<RestActivity, Set<number>> = { KITCHEN: new Set(), TV: new Set(), MARKET: new Set(), POOL: new Set(), STROLL: new Set() };
    // One person per seat (owner, 27/10/2026: two agents were sitting in the same place on the sofa).
    const freeSpot = (activity: RestActivity) => {
      for (let spot = 0; spot < REST_SPOTS[activity]; spot++) if (!occupied[activity].has(spot)) { occupied[activity].add(spot); return spot; }
      return -1;
    };
    /** The preferred rest activity if it has a free seat, otherwise any other with room. */
    const restPlace = (preferred: RestActivity): { activity: RestActivity; spot: number } => {
      for (const activity of [preferred, ...(Object.keys(REST_SPOTS) as RestActivity[]).filter((a) => a !== preferred)]) {
        const spot = freeSpot(activity);
        if (spot >= 0) return { activity, spot };
      }
      return { activity: "STROLL", spot: 0 };
    };
    const releaseSpot = (activity: RestActivity, spot: number) => occupied[activity].delete(spot);
    const latest = new Map<string, OfficeAgent>();
    let chatTimer = 6;
    let meetingNow = false, meetingData: Meeting | null = null, meetingTurn = -1, meetingCheck = 0, cashNow: Money = null, meetingFocus = false;
    let lastSync: [OfficeAgent[], string | null, Money, Meeting | null] | null = null;
    // In the room from the close until the boss closes the meeting (core/meeting meetingClock).
    const inMeeting = (meeting: Meeting | null) => ["GATHERING", "TALKING"].includes(meetingClock(new Date(), meeting).phase);
    const sync = (list: OfficeAgent[], sel: string | null, cash: Money, meeting: Meeting | null) => {
      lastSync = [list, sel, cash, meeting];
      meetingData = meeting; meetingNow = inMeeting(meeting);
      cashNow = cash;
      if (!meetingNow || !meetingFocus) drawMeeting(meeting, meetingNow, cash);
      for (const a of list) latest.set(a.id, a);
      const counters: Partial<Record<OfficeZone, number>> = {};
      const inRoom: (OfficeAgent | null)[] = COUNCILS.map(() => null);
      // Each agent has its own council room (by desk); when it is taken, the emptiest one.
      const roomCount = COUNCILS.map(() => 0);
      for (const id of [...deskOf.keys()]) if (!list.some((a) => a.id === id)) deskOf.delete(id);
      list.forEach((agent, i) => {
        if (!deskOf.has(agent.id)) { const used = new Set(deskOf.values()); deskOf.set(agent.id, DESKS.findIndex((_, d) => !used.has(d))); }
        const desk = Math.max(0, deskOf.get(agent.id)!);
        let r = people.get(agent.id);
        const first = !r;
        if (!r) {
          const made = makePerson(lookFor(agent.name, agent.id));
          const labelEl = document.createElement("div");
          labelEl.addEventListener("pointerdown", (e) => { e.stopPropagation(); select.current(agent.id); focusRef.current(agent.id); });
          const label = new CSS2DObject(labelEl); label.position.set(0, 2.05, 0); made.rig.add(label);
          const bubbleEl = document.createElement("div"); bubbleEl.className = "speech-bubble beep"; bubbleEl.hidden = true;
          const bubble = new CSS2DObject(bubbleEl); bubble.position.set(0, 3.0, 0); made.rig.add(bubble);
          made.group.traverse((o) => { o.userData.agentId = agent.id; });
          scene.add(made.group); pickables.push(made.group);
          r = { ...made, label, labelEl, bubble, bubbleEl, path: [], slot: null, key: "", phase: i * 1.7, zone: null, rest: null };
          people.set(agent.id, r);
          // Home after the day's work, back before the open (see `commute`).
          const walker = r;
          commute({ person: walker, id: agent.id, staff: false,
            exit: () => (walker.slot && !walker.path.length ? [...walker.slot.route].reverse() : []),
            place: () => (walker.slot ? { at: walker.slot.pos, face: walker.slot.face } : { at: [0, 0], face: 0 }),
            onLeave: () => { walker.path = []; if (walker.rest) { releaseSpot(walker.rest.activity, walker.rest.spot); walker.rest = null; } },
            onArrive: () => {
              // Their place may have changed while they were away: walk on to it.
              const slot = walker.slot, pos: V2 = [walker.group.position.x, walker.group.position.z];
              walker.path = slot && Math.hypot(pos[0] - slot.pos[0], pos[1] - slot.pos[1]) > 0.3 ? [...way(pos, slot.route.at(-1) ?? slot.pos), slot.pos] : [];
            } });
        }
        // Councils sit only in working hours (owner, 27/10/2026): outside them an agent rests instead.
        const zone: OfficeZone = agent.zone === "OUT" || (agent.zone === "MEETING" && !workingHours(new Date())) ? "COFFEE" : agent.zone;
        let index = counters[zone] ?? 0; counters[zone] = index + 1;
        if (zone === "MEETING") {
          const own = desk % COUNCILS.length;
          const room = roomCount[own] === 0 ? own : roomCount.indexOf(Math.min(...roomCount));
          index = room + COUNCILS.length * roomCount[room]; roomCount[room]++;
          inRoom[room] ??= agent;
        }
        if (meetingNow) {
          // End-of-day meeting: everyone at the long table.
          if (r.rest) { releaseSpot(r.rest.activity, r.rest.spot); r.rest = null; }
          r.zone = "MEETING";
          setTarget(r, meetingSlot(i), `TEAM:${i}`, first);
        } else if (!first && r.zone && REST_ZONES.includes(r.zone) && !REST_ZONES.includes(zone)) callToWork(r, agent, desk);
        if (!meetingNow) r.zone = zone;
        if (meetingNow) { /* seated above */ } else if (REST_ZONES.includes(zone)) {
          // Resting: keep the current activity; a newcomer starts in the kitchen or at the TV.
          if (!r.rest) {
            const { activity, spot } = restPlace(zone === "POOL" ? "TV" : "KITCHEN");
            r.rest = { activity, spot, timer: 20 + Math.random() * 20 };
            setTarget(r, restSlot(activity, spot), `REST:${activity}:${spot}`, first);
          }
        } else {
          if (r.rest) { releaseSpot(r.rest.activity, r.rest.spot); r.rest = null; }
          setTarget(r, slotFor(zone, index, desk), `${zone}:${index}:${desk}`, first);
        }
        r.label.position.y = 2.05 + (zone === "DESK" ? 0 : (index % 2) * 0.62);
        // Label (owner: "muito poluído, mas tem que ter essas informações"): one compact line with a
        // status dot, name, stock and today's move; company, holding and status on hover/selection.
        const { change } = quoteOf(agent.chart);
        const status = agent.holding > 0 ? "own" : meetingNow ? "council" : !agent.marketOpen ? "closed" : agent.debate?.verdict === "COMPRAR" ? "buy" : zone === "MEETING" ? "council" : "wait";
        const statusText = agent.holding > 0 ? `${agent.holding} ${agent.holding === 1 ? "ação" : "ações"} · ${signed(agent.pnl)}`
          : meetingNow ? "na reunião de fim de dia" : !agent.marketOpen ? "bolsa fechada" : agent.debate?.verdict === "COMPRAR" ? "vai comprar" : zone === "MEETING" ? "no conselho" : "esperando preço baixo";
        r.labelEl.className = `agent3d-label person compact ${tone(agent.pnl)} ${sel === agent.id ? "selected" : ""}`;
        r.labelEl.replaceChildren();
        const head = document.createElement("span"); head.className = "label-head";
        const dot = document.createElement("i"); dot.className = `status-dot ${status}`;
        const name = document.createElement("b"); name.textContent = `${agent.name} · ${agent.ticker}`;
        const trend = document.createElement("small");
        trend.className = change === null || Math.abs(change) < 0.0005 ? "" : change > 0 ? "up" : "down";
        trend.textContent = change === null ? "" : `${change >= 0 ? "▲" : "▼"}${(Math.abs(change) * 100).toFixed(1)}%`;
        head.append(dot, name, trend);
        const detail = document.createElement("span"); detail.className = "label-detail";
        const company = document.createElement("em"); company.textContent = companyProfile(agent.ticker).name;
        const line = document.createElement("span"); line.textContent = statusText;
        detail.append(company, line);
        r.labelEl.append(head, detail);
        r.labelEl.title = `${agent.name}: ${statusText}. ${agent.activity}`;
        drawDesk(desk, agent);
      });
      const used = new Set(deskOf.values());
      DESKS.forEach((_, d) => { if (!used.has(d)) drawDesk(d, null); });
      inRoom.forEach((agent, i) => drawRoom(i, agent));
      roomAgents = inRoom;
      drawWall(list);
      drawBoss(list, cash);
      drawBossPc(list, cash);
      drawReception(list);
      const bossNote = bossTag.element.querySelector("span");
      if (bossNote) bossNote.textContent = cash ? `guarda ${brl(cash.free)} na Genial` : "cuida do dinheiro";
      for (const [id, r] of people) if (!list.some((a) => a.id === id)) {
        scene.remove(r.group); people.delete(id);
        pickables.splice(pickables.indexOf(r.group), 1);
      }
    };

    // First person (owner, 27/10/2026): take over the boss and walk around the office.
    let fp = false, yaw = 0, pitch = 0;
    const keys = new Set<string>();
    const saved = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
    const MOVE_KEYS = ["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"];
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!MOVE_KEYS.includes(k)) return;
      if (e.type === "keyup") { keys.delete(k); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)))) return;
      // In the map view only W A S D move the camera: the arrows keep scrolling the page.
      if (!fp && k.length > 1) return;
      e.preventDefault(); keys.add(k);
      if (!fp && focusedNow.current) focusRef.current(null);
    };
    /** Map view (owner, 03/12/2026): W A S D slide the camera over the floor, forward being where it looks. */
    const forward = new THREE.Vector3(), slide = new THREE.Vector3();
    const panByKeys = (dt: number) => {
      if (!keys.size || !controls.enabled || entry.at >= 0) return;
      const ahead = Number(keys.has("w")) - Number(keys.has("s")), side = Number(keys.has("d")) - Number(keys.has("a"));
      if (!ahead && !side) return;
      forward.subVectors(controls.target, camera.position).setY(0).normalize();
      slide.set(forward.x * ahead - forward.z * side, 0, forward.z * ahead + forward.x * side)
        .normalize().multiplyScalar(camera.position.distanceTo(controls.target) * 0.7 * dt);
      // Stops a little past the floor's edge (a mouse drag that went further is not pulled back).
      const { x, z } = controls.target;
      slide.x = Math.max(Math.min(x, -26), Math.min(Math.max(x, 26), x + slide.x)) - x;
      slide.z = Math.max(Math.min(z, -16), Math.min(Math.max(z, 16), z + slide.z)) - z;
      camera.position.add(slide); controls.target.add(slide);
    };
    const onLook = (e: MouseEvent) => {
      if (!fp || document.pointerLockElement !== labels.domElement) return;
      yaw -= e.movementX * 0.0025; pitch = Math.max(-1.1, Math.min(1.1, pitch - e.movementY * 0.0025));
    };
    const onBlur = () => keys.clear();
    window.addEventListener("keydown", onKey); window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur); document.addEventListener("mousemove", onLook);
    const firstPerson = (on: boolean) => {
      if (on === fp) return;
      fp = on; keys.clear();
      if (on) {
        saved.pos.copy(camera.position); saved.target.copy(controls.target);
        controls.enabled = false; camera.fov = 70; camera.updateProjectionMatrix();
        // The boss stands up from his chair, in front of his desk, facing the office.
        bossPath.length = 0; bossState = "player"; bossPerson.group.visible = false;
        bossPerson.group.position.set(BOSS_X, 0, -9.4); yaw = 0; pitch = -0.05;
        inside.visible = true;
      } else {
        if (document.pointerLockElement === labels.domElement) document.exitPointerLock();
        // Back to the map view: the boss shows again, unless he has gone home.
        inside.visible = false; bossPerson.group.visible = (commuteOf.get(bossPerson.group)?.state ?? "in") !== "away";
        bossPerson.group.position.set(BOSS_DESK[0], 0, BOSS_DESK[1]); bossPerson.group.rotation.y = 0;
        bossState = "desk"; bossStaff.pose = "type";
        camera.fov = 34; camera.updateProjectionMatrix();
        camera.position.copy(saved.pos); controls.target.copy(saved.target); controls.enabled = true;
      }
    };

    const updateTv = (h: typeof tvHeadline, l: typeof tvLines) => { drawTv(tvCanvas, { headline: h, lines: l }); tvTexture.needsUpdate = true; };

    // Picking (the first click also unlocks the beep sound).
    const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
    let down: [number, number] | null = null;
    const onDown = (e: PointerEvent) => {
      down = [e.clientX, e.clientY]; unlockAudio();
      // In first person a click captures the mouse to look around (Esc releases it).
      if (fp && document.pointerLockElement !== labels.domElement) void labels.domElement.requestPointerLock?.();
    };
    const onUp = (e: PointerEvent) => {
      if (!down || fp || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
      const rect = labels.domElement.getBoundingClientRect();
      pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(pickables, true)[0];
      if (hit?.object.userData.agentId) { select.current(hit.object.userData.agentId); focusRef.current(hit.object.userData.agentId); }
      else focusRef.current(null); // a click on the office lets the person go
    };
    // Focus on a person: a short flight to them (from wherever the camera is), then the camera keeps
    // its angle and distance and moves along as they walk. The card follows them on screen.
    const focus = { id: null as string | null, at: -1, fromPos: new THREE.Vector3(), fromTarget: new THREE.Vector3(), last: new THREE.Vector3() };
    const FOCUS_FLY = 1.3, focusHead = new THREE.Vector3(), focusGoal = new THREE.Vector3(), focusCam = new THREE.Vector3(), onScreen = new THREE.Vector3();
    const setFocus = (id: string | null) => {
      if (id === focus.id) return;
      focus.id = id;
      if (card.current) card.current.style.visibility = "hidden"; // placed again on the next frame
      if (!id) { focus.at = -1; if (entry.at < 0) controls.enabled = true; return; }
      focus.at = reduced ? FOCUS_FLY : 0; focus.fromPos.copy(camera.position); focus.fromTarget.copy(controls.target);
      controls.enabled = false;
    };
    /** Each frame: fly in, then follow; place the card beside the person. */
    const followFocus = (dt: number) => {
      const r = focus.id ? people.get(focus.id) : undefined;
      const cardEl = card.current;
      if (!r) { if (cardEl) cardEl.style.visibility = "hidden"; return; }
      focusHead.set(r.group.position.x, 1.2, r.group.position.z);
      if (focus.at >= 0) {
        focus.at += dt;
        const k = Math.min(1, focus.at / FOCUS_FLY), smooth = k * k * (3 - 2 * k);
        // End about 15 m away, on the camera's side of the person, looking down at about 40°.
        const away = focusCam.copy(focus.fromPos).sub(focus.fromTarget).setY(0);
        if (away.lengthSq() < 0.01) away.set(0, 0, 1);
        away.normalize().multiplyScalar(11.5).setY(9.6);
        focusGoal.copy(focusHead).add(away);
        camera.position.lerpVectors(focus.fromPos, focusGoal, smooth);
        controls.target.lerpVectors(focus.fromTarget, focusHead, smooth);
        if (k >= 1) { focus.at = -1; controls.enabled = entry.at < 0; }
      } else {
        // Follow: move camera and target by how far the person walked (the owner can still turn and zoom).
        const step = focusCam.copy(focusHead).sub(focus.last);
        camera.position.add(step); controls.target.add(step);
      }
      focus.last.copy(focusHead);
      if (!cardEl) return;
      onScreen.set(r.group.position.x, 1.6, r.group.position.z).project(camera);
      const w = el.clientWidth, h = el.clientHeight, x = (onScreen.x + 1) / 2 * w, y = (1 - onScreen.y) / 2 * h;
      const cw = cardEl.offsetWidth, ch = cardEl.offsetHeight;
      const left = x + 56 + cw > w - 8 ? x - 56 - cw : x + 56;
      cardEl.style.visibility = onScreen.z > 1 ? "hidden" : "visible";
      cardEl.style.transform = `translate(${Math.round(Math.max(8, Math.min(w - cw - 8, left)))}px, ${Math.round(Math.max(56, Math.min(h - ch - 8, y - ch / 2)))}px)`;
    };
    labels.domElement.addEventListener("pointerdown", onDown);
    labels.domElement.addEventListener("pointerup", onUp);
    // The middle button turns the office: stop the browser's auto-scroll from moving the page.
    const noAutoScroll = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); };
    labels.domElement.addEventListener("mousedown", noAutoScroll);
    labels.domElement.addEventListener("auxclick", noAutoScroll);

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h); labels.setSize(w, h);
      camera.aspect = w / h;
      camera.position.copy(home).multiplyScalar(w / h < 1.2 ? 1.45 : 1);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize); observer.observe(el); resize();
    let inView = false;
    let pageVisible = !document.hidden;
    let running = false;
    let lastFrameAt = 0;
    const frameInterval = mobile ? 1000 / 30 : 1000 / 45;

    const pose = (p: Person, kind: Pose | "walk", t: number, phase: number) => {
      const swing = reduced ? 0 : Math.sin(t * 7 + phase);
      p.mug.visible = kind === "chat" || kind === "phoneCoffee" || kind === "sitPhoneCoffee"; p.cue.visible = kind === "cue"; p.phone.visible = false;
      p.shoulders.forEach((s) => (s.rotation.z = 0));
      const seated = kind === "sit" || kind === "type" || kind === "talk" || kind === "watch" || kind === "sitPhone" || kind === "sitPhoneCoffee";
      p.rig.position.y = seated ? SEAT_Y / S - 0.92 : kind === "walk" ? Math.abs(swing) * 0.02 : 0;
      p.head.rotation.set(0, 0, 0);
      if (kind === "walk") {
        p.hips[0].rotation.x = swing * 0.5; p.hips[1].rotation.x = -swing * 0.5;
        p.knees[0].rotation.x = Math.max(0, -swing) * 0.6; p.knees[1].rotation.x = Math.max(0, swing) * 0.6;
        p.shoulders[0].rotation.x = -swing * 0.45; p.shoulders[1].rotation.x = swing * 0.45;
        p.elbows.forEach((e) => (e.rotation.x = -0.25));
        return;
      }
      p.hips.forEach((h) => (h.rotation.x = seated ? -Math.PI / 2 : 0));
      p.knees.forEach((k) => (k.rotation.x = seated ? Math.PI / 2 : 0));
      if (kind === "type") {
        // At the desk: mostly typing; now and then a call to the broker or a look at the colleague opposite.
        const moment = reduced ? 0.5 : ((t / 40 + phase * 0.37) % 1);
        p.shoulders.forEach((s, i) => (s.rotation.x = -0.75 + (reduced ? 0 : Math.sin(t * 16 + phase + i) * 0.05)));
        p.elbows.forEach((e) => (e.rotation.x = -0.85));
        p.head.rotation.x = 0.12;
        if (moment < 0.1) {
          p.phone.visible = true;
          p.shoulders[0].rotation.x = -0.45; p.shoulders[0].rotation.z = 0.35; p.elbows[0].rotation.x = -2.5;
          p.head.rotation.x = 0; p.head.rotation.z = 0.12;
        } else if (moment < 0.17) {
          p.shoulders.forEach((s) => (s.rotation.x = -0.35)); p.elbows.forEach((e) => (e.rotation.x = -0.6));
          p.head.rotation.x = -0.12; p.head.rotation.y = Math.sin(t * 0.8 + phase) * 0.3;
        }
      } else if (kind === "talk") {
        // Council debate: one hand gestures now and then, the head turns between colleagues.
        const gesture = reduced ? 0 : Math.max(0, Math.sin(t * 1.1 + phase));
        const other = reduced ? 0 : Math.max(0, Math.sin(t * 0.9 + phase + 2));
        p.shoulders[0].rotation.x = -0.45 - other * 0.5; p.shoulders[1].rotation.x = -0.45 - gesture * 0.8;
        p.elbows[0].rotation.x = -0.9 - other * 0.3; p.elbows[1].rotation.x = -0.9 - gesture * 0.5;
        p.head.rotation.y = reduced ? 0 : Math.sin(t * 0.5 + phase) * 0.45;
      } else if (kind === "chat") {
        // Kitchen: holding a coffee, a sip now and then, turning to chat.
        const sip = reduced ? 0 : Math.max(0, Math.sin(t * 0.6 + phase) - 0.7) * 3;
        p.shoulders[0].rotation.x = 0.05; p.elbows[0].rotation.x = -0.15;
        p.shoulders[1].rotation.x = -0.35 - sip * 0.5; p.elbows[1].rotation.x = -1.4 - sip * 0.5;
        p.head.rotation.y = reduced ? 0 : Math.sin(t * 0.4 + phase) * 0.6;
        p.head.rotation.x = -sip * 0.2;
      } else if (kind === "cue") {
        // Pool: lean in and take a shot now and then.
        const shot = reduced ? 0 : Math.max(0, Math.sin(t * 1.3 + phase));
        p.shoulders[0].rotation.x = -1.0; p.elbows[0].rotation.x = -0.4;
        p.shoulders[1].rotation.x = -0.8 + shot * 0.35; p.elbows[1].rotation.x = -0.6;
        p.head.rotation.x = 0.25;
      } else if (kind === "look") {
        // Looking up at the market panel, a hand on the chin now and then.
        const think = reduced ? 0 : Math.max(0, Math.sin(t * 0.5 + phase));
        p.head.rotation.x = -0.18; p.head.rotation.y = reduced ? 0 : Math.sin(t * 0.3 + phase) * 0.3;
        p.shoulders[0].rotation.x = 0; p.elbows[0].rotation.x = -0.1;
        p.shoulders[1].rotation.x = -0.5 * think; p.elbows[1].rotation.x = -2.2 * think;
      } else if (kind === "phone" || kind === "sitPhone" || kind === "phoneCoffee" || kind === "sitPhoneCoffee") {
        // On a break: phone in front of the face, head down, thumb scrolling (standing or on a sofa);
        // with a coffee, the other hand holds the mug and takes a sip now and then.
        p.phone.visible = true;
        const scroll = reduced ? 0 : Math.sin(t * 3 + phase) * 0.04;
        p.shoulders[0].rotation.x = -0.95; p.shoulders[0].rotation.z = 0.25; p.elbows[0].rotation.x = -1.55 + scroll;
        if (kind === "phoneCoffee" || kind === "sitPhoneCoffee") {
          const sip = reduced ? 0 : Math.max(0, Math.sin(t * 0.45 + phase) - 0.8) * 4;
          p.shoulders[1].rotation.x = -0.35 - sip * 0.4; p.elbows[1].rotation.x = -1.35 - sip * 0.5;
        } else { p.shoulders[1].rotation.x = -0.6; p.elbows[1].rotation.x = -1.3; }
        p.head.rotation.x = 0.4; p.head.rotation.y = reduced ? 0 : Math.sin(t * 0.15 + phase) * 0.1;
      } else if (kind === "watch") {
        p.shoulders.forEach((s) => (s.rotation.x = -0.35)); p.elbows.forEach((e) => (e.rotation.x = -0.9));
        p.head.rotation.y = reduced ? 0 : Math.sin(t * 0.2 + phase) * 0.15;
        // Half of them with a coffee on the sofa, a sip now and then.
        if (Math.floor(phase * 3) % 2 === 0) {
          const sip = reduced ? 0 : Math.max(0, Math.sin(t * 0.5 + phase) - 0.75) * 4;
          p.mug.visible = true; p.shoulders[1].rotation.x = -0.55 - sip * 0.4; p.elbows[1].rotation.x = -1.3 - sip * 0.5; p.head.rotation.x = -sip * 0.15;
        }
      } else {
        p.shoulders.forEach((s) => (s.rotation.x = seated ? -0.4 : (reduced ? 0 : Math.sin(t * 1.2 + phase) * 0.04)));
        p.elbows.forEach((e) => (e.rotation.x = seated ? -0.7 : -0.1));
      }
    };

    // The mug stays upright in the hand whatever the arm does (owner, 26/10/2026: it was lying sideways).
    const keepUpright = (p: Person) => { p.mug.rotation.x = -(p.shoulders[1].rotation.x + p.elbows[1].rotation.x); };

    // The Sims cutaway: drop walls between the camera and the rooms, smoothly.
    const view = new THREE.Vector3(), toCam = new THREE.Vector3();
    const cutaway = (dt: number) => {
      view.subVectors(controls.target, camera.position).setY(0).normalize();
      for (const w of walls) {
        toCam.subVectors(camera.position, w.center).setY(0);
        // With a margin on each test (owner, 10/11/2026: "esse vidro tá piscando"): a wall right at the
        // limit, as the camera drifts or follows someone, used to drop and rise every frame, and its glass with it.
        const facingAmount = Math.abs(w.normal.dot(view)), sideOfCamera = toCam.dot(w.normal);
        const facing = facingAmount > (w.cut ? 0.28 : 0.4);
        const cut = facing && (!w.outer || sideOfCamera > (w.cut ? -0.6 : 0.6));
        w.cut = cut;
        const target = cut ? 0.35 / w.full : 1;
        const s = w.mesh.scale.y + (target - w.mesh.scale.y) * Math.min(1, dt * 8);
        w.mesh.scale.y = s;
        for (const item of w.items) item.visible = s > 0.6;
      }
    };

    const walk = (p: Person, path: V2[], speed: number, dt: number) => {
      const [tx, tz] = path[0];
      const pos = p.group.position, dx = tx - pos.x, dz = tz - pos.z, dist = Math.hypot(dx, dz), step = speed * dt;
      if (dist <= step) { pos.x = tx; pos.z = tz; path.shift(); }
      else { pos.x += (dx / dist) * step; pos.z += (dz / dist) * step; p.group.rotation.y = Math.atan2(dx, dz); }
    };

    // Going home and coming back (owner, 01/11/2026: "depois do horário de expediente as pessoas do
    // escritório podem ir para casa entrando no elevador e sumindo, e voltar antes da bolsa abrir;
    // inclusive o chefe, supervisora, assistente e secretária; podem ficar depois do horário se
    // quiserem; só podem ir embora quando a bolsa fechar e depois da reunião"). On trading days each
    // person arrives between 08:00 and 09:20 (São Paulo), before the open at 10:00, and leaves after the
    // team meeting (never before 17:05, never during it): most soon after, about a quarter later in the
    // evening. Times differ per person and per day but stay fixed within a day. Weekends and B3
    // holidays: nobody comes in. Leaving: to the elevator, and gone; arriving: out of the elevator, to
    // their place. While away or on the way, their usual routine waits.
    // By elevator (owner, 10/11/2026): whoever leaves walks to the elevator, the first one presses the
    // button, they wait, the cab comes up, the doors open and they get in, up to its capacity; the doors
    // close and the cab goes down with them. After a short wait it comes back for whoever is left.
    // Arrivals come up in it the same way and walk out.
    // States: in -> leaving (to the button or the queue) -> waiting -> boarding -> riding (down) -> away;
    // away -> queued (downstairs) -> riding (up) -> arriving -> in.
    type Commute = { person: Person; id: string; staff: boolean; state: "in" | "leaving" | "waiting" | "boarding" | "riding" | "away" | "queued" | "arriving"; path: V2[];
      /** The way from their place to the open floor (rooms have doors), and their place itself. */
      exit: () => V2[]; place: () => { at: V2; face: number }; onLeave?: () => void; onArrive?: () => void;
      /** Their spot in the queue by the elevator, their place in the cab, a pause (pressing the button). */
      spot?: number; seat?: number; press?: boolean; wait?: number };
    const commuters: Commute[] = [], commuteOf = new Map<THREE.Object3D, Commute>();
    const LIFT_X = ELEVATOR.x, LIFT_Z = TOWER.depth / 2 + ELEVATOR.depth / 2;
    /** Just inside the landing doors, and just outside them. */
    const SILL_IN: V2 = [LIFT_X, TOWER.depth / 2 + 0.45], SILL_OUT: V2 = [LIFT_X, TOWER.depth / 2 - 0.75];
    /** Where the button is pressed (beside the doors, on the right). */
    const BUTTON: V2 = [ELEVATOR.x + ELEVATOR.width / 2 + 0.35, TOWER.depth / 2 - 0.55];
    /** Six places in the cab, two rows of three, all facing the doors. */
    const CAB_SEATS: V2[] = [-0.7, 0, 0.7].flatMap((dx) => [-0.55, 0.45].map((dz): V2 => [LIFT_X + dx, LIFT_Z + dz]));
    /** The queue: free floor in front of the elevator, nearest first. */
    const QUEUE: V2[] = [];
    for (const z of [12.5, 11.7, 10.9, 10.2]) for (let x = -20.1; x <= -13.4; x += 0.75) {
      if (Math.hypot(x - LIFT_X, z - SILL_OUT[1]) < 0.9 || Math.hypot(x - BUTTON[0], z - BUTTON[1]) < 0.7 || nav.blocks(x, z, 0.32)) continue;
      QUEUE.push([x, z]);
    }
    QUEUE.sort((a, b) => Math.hypot(a[0] - LIFT_X, a[1] - SILL_OUT[1]) - Math.hypot(b[0] - LIFT_X, b[1] - SILL_OUT[1]));
    const LIFT_DOWN = -24, LIFT_TRIP = reduced ? 0.3 : 5.5, LIFT_DOORS = reduced ? 0.1 : 1.3, LIFT_PAUSE = reduced ? 0.2 : 5;
    const lift = { state: "here" as "here" | "opening" | "open" | "closing" | "down" | "below" | "up", y: 0, doors: 0, t: 0, called: false, riders: [] as Commute[] };
    let liftShown = `${FLOOR}`;
    const hash = (key: string) => { let h = 2166136261; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619); return ((h >>> 0) % 10000) / 10000; };
    const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
    const LEAVE_FROM = minutesOf("17:05"), CLOSES = minutesOf("22:00");
    const expected = (id: string, staffMember: boolean) => {
      const c = saoPauloClock(new Date());
      if (["Sat", "Sun"].includes(c.weekday) || B3_CALENDAR[c.year]?.closed[c.date]) return false;
      const now = minutesOf(c.time);
      // The office closes at 22:00 (owner, 01/11/2026): by then everybody has gone home.
      if (now >= CLOSES) return false;
      const arrive = (staffMember ? 8 * 60 : 8 * 60 + 20) + hash(`${id}:in:${c.date}`) * (staffMember ? 40 : 60);
      if (now < arrive) return false;
      if (now < LEAVE_FROM || inMeeting(meetingData)) return true;
      const late = hash(`${id}:late:${c.date}`) < 0.25, extra = hash(`${id}:out:${c.date}`);
      return now < LEAVE_FROM + 10 + (late ? 120 + extra * 150 : extra * 45);
    };
    const faceTowards = (p: Person, at: V2) => { p.group.rotation.y = Math.atan2(at[0] - p.group.position.x, at[1] - p.group.position.z); };
    const takeSpot = (c: Commute) => {
      const used = new Set(commuters.map((o) => o.spot).filter((n): n is number => n !== undefined));
      const free = QUEUE.findIndex((_, i) => !used.has(i));
      c.spot = free >= 0 ? free : QUEUE.length - 1;
      return QUEUE[c.spot];
    };
    /** Their usual routine runs only while they are in. */
    const present = (p: Person) => (commuteOf.get(p.group)?.state ?? "in") === "in";
    const showPerson = (p: Person, on: boolean) => { p.group.visible = on; p.group.traverse((o) => { if (o instanceof CSS2DObject) o.visible = on; }); };
    const way = (from: V2, to: V2): V2[] => nav.path(from, to) ?? [to];
    const commute = (c: Omit<Commute, "state" | "path">) => {
      const entry: Commute = { ...c, state: "in", path: [] };
      commuters.push(entry); commuteOf.set(c.person.group, entry);
      if (!expected(c.id, c.staff)) { entry.state = "away"; showPerson(c.person, false); }
      return entry;
    };
    let commuteCheck = 0;
    const updateCommute = (dt: number, t: number) => {
      commuteCheck -= dt;
      const recheck = commuteCheck <= 0;
      if (recheck) commuteCheck = 2;
      for (const c of commuters) {
        // The boss stays while the owner walks in his shoes (first person).
        if (recheck && !(fp && c.person === bossPerson)) {
          const want = expected(c.id, c.staff);
          // Downstairs, waiting for the cab to bring them up.
          if (want && c.state === "away") c.state = "queued";
          else if (!want && c.state === "queued") c.state = "away";
          else if (!want && (c.state === "in" || c.state === "arriving")) {
            const exit = c.state === "in" ? c.exit() : [], pos: V2 = [c.person.group.position.x, c.person.group.position.z];
            c.onLeave?.();
            const from = exit.at(-1) ?? pos;
            // The first to get there presses the button; the others just join the queue.
            const someoneCalled = lift.called || commuters.some((o) => o !== c && o.state === "leaving" && o.press);
            c.press = !someoneCalled;
            const goal = c.press ? BUTTON : takeSpot(c);
            c.path = [...exit, ...way(from, goal), goal]; c.state = "leaving";
          }
        }
        if (c.wait !== undefined && c.wait > 0) { c.wait -= dt; pose(c.person, "look", t, 1); continue; }
        if (c.state === "leaving" || c.state === "arriving" || c.state === "boarding") {
          if (c.path.length) { walk(c.person, c.path, reduced ? 40 : 1.5, dt); pose(c.person, "walk", t, 1); continue; }
          if (c.state === "leaving" && c.press) {
            // At the button: press it (it lights), then take a place in the queue.
            if (c.wait === undefined) { faceTowards(c.person, [BUTTON[0], BUTTON[1] + 1]); c.wait = reduced ? 0 : 0.9; lift.called = true; continue; }
            c.wait = undefined; c.press = false;
            const spot = takeSpot(c);
            c.path = [...way(BUTTON, spot), spot]; continue;
          }
          if (c.state === "leaving") { c.state = "waiting"; faceTowards(c.person, SILL_OUT); lift.called = true; continue; }
          if (c.state === "boarding") { c.state = "riding"; c.person.group.rotation.y = Math.PI; continue; }
          c.person.group.rotation.y = c.place().face; c.state = "in"; c.onArrive?.();
          continue;
        }
        if (c.state === "waiting") pose(c.person, "stand", t, 1);
        if (c.state === "riding") { c.person.group.position.y = lift.y; pose(c.person, "stand", t, 1); }
      }
      updateLift(dt);
    };
    /** The cab: up and down the shaft, the doors, who gets in and out. */
    const updateLift = (dt: number) => {
      const waiting = commuters.filter((c) => c.state === "waiting");
      const room = () => CAB_SEATS.length - lift.riders.length;
      const ease = (k: number) => k * k * (3 - 2 * k);
      switch (lift.state) {
        case "here":
          if (waiting.length || lift.called) { lift.state = "opening"; lift.t = 0; }
          else if (commuters.some((c) => c.state === "queued")) { lift.state = "down"; lift.t = 0; }
          break;
        case "opening":
          lift.doors = Math.min(1, lift.doors + dt / LIFT_DOORS);
          if (lift.doors >= 1) {
            lift.state = "open"; lift.t = 0;
            // Who came up walks out to their place.
            for (const c of lift.riders) {
              const exit = c.exit(), place = c.place(), start = exit.at(-1) ?? place.at;
              c.person.group.position.y = 0; c.seat = undefined; c.state = "arriving";
              c.path = [SILL_IN, SILL_OUT, ...way(SILL_OUT, start), ...[...exit].reverse(), place.at];
            }
            lift.riders = [];
          }
          break;
        case "open": {
          lift.t += dt;
          // Get in, up to the cab's capacity, the nearest to the doors first.
          for (const c of waiting.sort((a, b) => (a.spot ?? 0) - (b.spot ?? 0))) {
            if (room() <= 0) break;
            const seat = CAB_SEATS.findIndex((_, i) => !lift.riders.some((o) => o.seat === i));
            c.seat = seat; c.spot = undefined; c.state = "boarding"; lift.riders.push(c);
            c.path = [SILL_OUT, SILL_IN, CAB_SEATS[seat]];
          }
          lift.called = commuters.some((c) => c.state === "waiting");
          // Someone almost there (they pressed the button and are walking up) is waited for, a little.
          const coming = room() > 0 && lift.t < 10 && commuters.some((c) => c.state === "leaving"
            && Math.hypot(c.person.group.position.x - SILL_OUT[0], c.person.group.position.z - SILL_OUT[1]) < 4);
          const settled = !coming && !commuters.some((c) => c.state === "boarding" || (c.state === "arriving" && c.person.group.position.z > SILL_OUT[1] - 0.2));
          // Close a moment after the last one is in (or when it is full); never on someone in the doorway.
          if (settled && (lift.t > (reduced ? 0.2 : 3) || (room() === 0 && lift.t > 1))) { lift.state = "closing"; lift.t = 0; }
          break;
        }
        case "closing":
          lift.doors = Math.max(0, lift.doors - dt / LIFT_DOORS);
          // Someone just got there and there is room: open again.
          if (waiting.length && room() > 0) { lift.state = "opening"; break; }
          if (lift.doors <= 0) {
            lift.called = waiting.length > 0;
            lift.state = lift.riders.length ? "down" : "here"; lift.t = 0;
          }
          break;
        case "down":
          lift.t = Math.min(1, lift.t + dt / LIFT_TRIP);
          lift.y = LIFT_DOWN * ease(lift.t);
          if (lift.t >= 1) {
            // Downstairs: they are gone.
            for (const c of lift.riders) { showPerson(c.person, false); c.person.group.position.y = 0; c.seat = undefined; c.state = "away"; }
            lift.riders = []; lift.state = "below"; lift.t = 0;
          }
          break;
        case "below": {
          lift.t += dt;
          const queued = commuters.filter((c) => c.state === "queued");
          // A short wait downstairs, then back up for whoever called, bringing whoever is arriving.
          if (lift.t < LIFT_PAUSE || !(queued.length || lift.called || waiting.length)) break;
          for (const c of queued.slice(0, CAB_SEATS.length)) {
            const seat = lift.riders.length;
            c.seat = seat; c.state = "riding"; lift.riders.push(c);
            showPerson(c.person, true); c.person.group.position.set(CAB_SEATS[seat][0], lift.y, CAB_SEATS[seat][1]); c.person.group.rotation.y = Math.PI;
          }
          lift.state = "up"; lift.t = 0;
          break;
        }
        case "up":
          lift.t = Math.min(1, lift.t + dt / LIFT_TRIP);
          lift.y = LIFT_DOWN * (1 - ease(lift.t));
          if (lift.t >= 1) { lift.y = 0; lift.state = "opening"; }
          break;
      }
      liftParts.cab.position.y = lift.y;
      for (const d of liftParts.doors) d.mesh.position.x = d.x + d.side * lift.doors * (ELEVATOR.width / 2 - 0.4);
      if (liftParts.button) liftParts.button.emissiveIntensity = lift.called ? 2.6 : 0.8;
      const shown = lift.state === "down" ? `${FLOOR} ▼` : lift.state === "up" ? `${FLOOR} ▲` : lift.state === "below" ? "T" : `${FLOOR}`;
      if (shown !== liftShown) { liftShown = shown; liftParts.showDisplay(shown); }
    };
    // The staff: boss, assistant, receptionist, supervisor and the council analysts.
    const officeExit = (x: number): V2[] => [[x, -7.2], [x, CORRIDOR_Z]];
    commute({ person: bossPerson, id: "boss", staff: true, exit: () => officeExit(BOSS_X), place: () => ({ at: BOSS_DESK, face: 0 }),
      onLeave: () => { bossPath.length = 0; bossState = "desk"; bossStaff.pose = "type"; } });
    commute({ person: assistant, id: "assistant", staff: true, exit: () => officeExit(BOSS_X), place: () => ({ at: ASSIST_DESK, face: Math.PI }),
      onLeave: () => { assistPath.length = 0; assistState = "desk"; assistTimer = 30; } });
    commute({ person: receptionist, id: "receptionist", staff: true, exit: () => [[-17.2, 8.3]], place: () => ({ at: [-19.5, 8.3], face: 0 }) });
    commute({ person: supervisor, id: "supervisor", staff: true, exit: () => [], place: () => ({ at: [-22.4, -4.2], face: 0 }),
      onLeave: () => { supPath.length = 0; supState = "patrol"; patrolWait = 0; } });
    for (const a of analysts) {
      commute({ person: a.member.person, id: `analyst:${a.room}:${a.seat}`, staff: false,
        // From their chair, out of the room; already out on a break, straight from where they are.
        exit: () => (a.state === "seat" ? roomExit(a.room, a.seat) : []), place: () => { const s = councilSeat(a.room, a.seat); return { at: s.pos, face: s.face }; },
        onLeave: () => { if (a.spot >= 0) takenSpots.delete(a.spot); Object.assign(a, { state: "seat", path: [], spot: -1, corner: false }); a.member.away = false; } });
    }

    let shooter: Walker | null = null, shotAt = 0, shotDone = true, poolTurn = 0, poolWait = 1;
    const clock = new THREE.Clock();
    let frame = 0;
    const tick = (now: number) => {
      if (!running) return;
      frame = 0;
      if (now - lastFrameAt < frameInterval) {
        frame = requestAnimationFrame(tick);
        return;
      }
      lastFrameAt = now;
      const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
      if (!reduced) surroundings.userData.update?.(dt);
      if (entry.at >= 0) {
        entry.at += dt;
        const k = Math.min(1, entry.at / 2.4), smooth = k * k * (3 - 2 * k);
        camera.position.lerpVectors(entry.from, home, smooth);
        if (k >= 1) { entry.at = -1; controls.maxDistance = 62; controls.enabled = true; }
      }
      updateCommute(dt, t);
      {
        // Office lights: fade on when someone is in, off when the office is empty.
        const anyone = commuters.some((c) => c.state !== "away");
        if (officeHasStaff !== anyone) {
          officeHasStaff = anyone;
          setDisplaysPowered(anyone);
          if (anyone) startAmbienceIfOn();
          else { stopAmbience?.(); stopAmbience = null; }
        }
        lightsOn += ((anyone ? 1 : 0) - lightsOn) * Math.min(1, dt * 1.5);
        if (nightAt >= 0) {
          nightAt += dt;
          const k = Math.min(1, nightAt / NIGHT_FADE), smooth = k * k * (3 - 2 * k);
          nightAmount = nightFrom + (nightTarget - nightFrom) * smooth;
          applyOfficeLighting(nightAmount);
          if (k >= 1) nightAt = -1;
        }
        officeLight.intensity = lightsOn * (0.2 + 0.9 * nightAmount);
        downLight.intensity = lightsOn * 0.9 * nightAmount;
        const daySky = baseSky - 0.25 * (1 - lightsOn), nightSky = baseSky * (0.25 + 0.75 * lightsOn);
        sky.intensity = daySky + (nightSky - daySky) * nightAmount;
        ceilingPanel.emissiveIntensity = 0.9 * lightsOn;
        for (const s of lampShades) s.mat.emissiveIntensity = s.base * (0.15 + 0.85 * lightsOn);
      }
      for (const r of people.values()) {
        if (!present(r)) continue; // gone home, or on the way in or out
        if (r.path.length) {
          walk(r, r.path, reduced ? 40 : 2.4, dt);
          pose(r, "walk", t, r.phase);
          if (!r.path.length && r.slot) r.group.rotation.y = r.slot.face;
        } else if (r.slot) {
          // Pool: only the player whose turn it is leans in with the cue; the others wait holding theirs.
          if (r.slot.pose === "cue") { pose(r, shooter === r && performance.now() < shotAt ? "cue" : "stand", t, r.phase); r.cue.visible = true; }
          // Resting agents pick up the phone now and then (owner, 27/10/2026): about a quarter of the time.
          else if (r.rest && !meetingNow && !reduced && (t / 70 + r.phase * 0.37) % 1 < 0.25 && ["chat", "stand", "watch"].includes(r.slot.pose)) {
            // The kitchen keeps its coffee; on the sofas, those who had a mug keep it too.
            const mug = r.slot.pose === "chat" || (r.slot.pose === "watch" && Math.floor(r.phase * 3) % 2 === 0);
            pose(r, r.slot.pose === "watch" ? (mug ? "sitPhoneCoffee" : "sitPhone") : (mug ? "phoneCoffee" : "phone"), t, r.phase);
          }
          else pose(r, r.slot.pose, t, r.phase);
        }
        keepUpright(r);
      }
      // Pool game: when the balls stop, the next player shoots the cue ball at a coloured ball.
      {
        const players = [...people.values()].filter((r) => r.rest?.activity === "POOL" && !r.path.length && present(r));
        const moving = balls.some((b) => !b.potted && Math.hypot(b.vx, b.vz) > 0.01);
        if (shooter && performance.now() >= shotAt && !shotDone) {
          const cue = balls[0], targets = balls.filter((b, k) => k && !b.potted);
          const target = targets[Math.floor(Math.random() * targets.length)];
          if (target) {
            const angle = Math.atan2(target.z - cue.z, target.x - cue.x) + (Math.random() - 0.5) * 0.12, speed = 1.4 + Math.random();
            cue.vx = Math.cos(angle) * speed; cue.vz = Math.sin(angle) * speed;
          }
          shotDone = true;
        }
        if (!moving && performance.now() > shotAt + 600) {
          if (balls[0].potted) { balls[0].potted = false; balls[0].mesh.visible = true; balls[0].x = -0.8; balls[0].z = 0; }
          if (balls.filter((b, k) => k && !b.potted).length <= 1) rack();
          poolWait -= dt;
          if (players.length && poolWait <= 0) {
            shooter = players[poolTurn++ % players.length]; shotAt = performance.now() + 1700; shotDone = false; poolWait = 2.5;
            if (shooter.bubbleEl.hidden && Math.random() < 0.3) show(shooter.bubbleEl, ["Minha vez!", "Bola 3 na caçapa do canto.", "Essa é fácil..."][poolTurn % 3], 2);
          }
        }
        for (let step = 0; step < 2; step++) {
          const h = dt / 2;
          for (const b of balls) {
            if (b.potted) continue;
            b.x += b.vx * h; b.z += b.vz * h;
            const drag = Math.exp(-0.9 * h); b.vx *= drag; b.vz *= drag;
            if (Math.hypot(b.vx, b.vz) < 0.02) b.vx = b.vz = 0;
            if (Math.abs(b.x) > FELT.x) { b.x = Math.sign(b.x) * FELT.x; b.vx *= -0.8; }
            if (Math.abs(b.z) > FELT.z) { b.z = Math.sign(b.z) * FELT.z; b.vz *= -0.8; }
            if (POCKETS.some(([px, pz]) => Math.hypot(b.x - px, b.z - pz) < 0.09)) { b.potted = true; b.vx = b.vz = 0; b.mesh.visible = false; }
          }
          for (let a = 0; a < balls.length; a++) for (let c = a + 1; c < balls.length; c++) {
            const p = balls[a], q = balls[c];
            if (p.potted || q.potted) continue;
            const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
            if (d === 0 || d >= BALL_R * 2) continue;
            const nx = dx / d, nz = dz / d, push = (BALL_R * 2 - d) / 2;
            p.x -= nx * push; p.z -= nz * push; q.x += nx * push; q.z += nz * push;
            const rel = (q.vx - p.vx) * nx + (q.vz - p.vz) * nz;
            if (rel < 0) { p.vx += rel * nx; p.vz += rel * nz; q.vx -= rel * nx; q.vz -= rel * nz; }
          }
        }
        for (const b of balls) b.mesh.position.set(POOL_TABLE[0] + b.x, 0.95 + BALL_R, POOL_TABLE[1] + b.z);
      }
      wallTimer -= dt;
      if (wallTimer <= 0) { wallTimer = 10; wallPage++; drawWall(wallList); }
      // End-of-day meeting: the minutes are a conversation, line by line, each as long as it takes to
      // say; every screen is at the same line (owner, 27/10/2026).
      meetingCheck -= dt;
      if (meetingCheck <= 0) {
        meetingCheck = 0.5;
        const clock = meetingClock(new Date(), meetingData);
        // Into the room at the close, out when the boss ends it: re-seat everyone.
        if (inMeeting(meetingData) !== meetingNow && lastSync) sync(...lastSync);
        if (clock.phase === "TALKING" && clock.index !== meetingTurn && meetingData) {
          meetingTurn = clock.index;
          const line = meetingData.lines[clock.index], seconds = Math.max(2, clock.remaining - 1);
          const text = line.text.length > 230 ? `${line.text.slice(0, 228)}…` : line.text;
          const agent = latest.get(line.agentId);
          // One at a time (owner, 27/10/2026): nobody else's bubble while someone speaks.
          for (const [id, r] of people) if (id !== line.agentId) r.bubbleEl.hidden = true;
          if (line.agentId !== "BOSS") bossBubble.hidden = true;
          if (line.agentId !== "SUPERVISOR") supBubbleEl.hidden = true;
          // The screen follows the speaker: the agent's chart and numbers, or the summary for the boss and supervisor.
          if (agent) { meetingFocus = true; drawMeetingAgent(agent, line.text); }
          else { meetingFocus = false; drawMeeting(meetingData, true, cashNow); }
          if (line.agentId === "BOSS") { if (bossState === "meeting") show(bossBubble, text, seconds); }
          else if (line.agentId === "SUPERVISOR") { if (supState === "meeting") { supBubbleEl.textContent = text; supBubbleEl.hidden = false; supTalkUntil = performance.now() + seconds * 1000; } }
          else { const speaker = people.get(line.agentId); if (speaker) show(speaker.bubbleEl, text, seconds); }
        }
        if (clock.phase !== "TALKING") meetingTurn = -1;
      }
      // Boss: to the head of the meeting table after the close, back to the desk when he ends it.
      if (present(bossPerson)) {
        if (meetingNow && bossState === "desk") { bossState = "going"; bossPath.push(...toMeeting(BOSS_DESK, BOSS_SEAT)); }
        if (!meetingNow && bossState === "meeting") { bossState = "back"; bossPath.push(...fromMeeting(BOSS_SEAT, BOSS_DESK)); }
        if (bossPath.length) { walk(bossPerson, bossPath, reduced ? 40 : 1.6, dt); pose(bossPerson, "walk", t, 7); }
        else if (bossState === "going") { bossState = "meeting"; bossPerson.group.rotation.y = Math.PI / 2; bossStaff.pose = "talk"; }
        else if (bossState === "back") { bossState = "desk"; bossPerson.group.rotation.y = 0; bossStaff.pose = "type"; }
      }
      for (const s of staff) if (!s.away && present(s.person) && (s !== bossStaff || (!bossPath.length && bossState !== "player"))) pose(s.person, s.pose, t, s.phase);
      // Council analysts: free outside their hours, back at their tables from 09:30.
      const working = workingHours(new Date()), analystsOn = workingHours(new Date(), ANALYSTS_FROM);
      for (const a of analysts) {
        const p = a.member.person;
        if (!present(p)) continue;
        if (a.state === "seat") {
          if (analystsOn) continue;
          a.timer -= dt;
          if (a.timer > 0) continue;
          a.timer = 30 + Math.random() * 150;
          const corner = toCorner(a.room, a.seat);
          if (corner && Math.random() < 0.3 && !analysts.some((x) => x.room === a.room && x.corner)) {
            Object.assign(a, { state: "going", corner: true, path: corner });
            a.member.away = true;
            continue;
          }
          const free = breakSpots.filter((i) => !takenSpots.has(i));
          if (!free.length) continue;
          const spot = free[Math.floor(Math.random() * free.length)], exit = roomExit(a.room, a.seat);
          const way = nav.path(exit.at(-1)!, BREAK_SPOTS[spot][0]);
          if (!way) continue;
          takenSpots.add(spot);
          Object.assign(a, { state: "going", spot, path: [...exit, ...way] });
          a.member.away = true;
        } else if (a.state === "going" || a.state === "back") {
          if (a.path.length) { walk(p, a.path, reduced ? 40 : 1.4, dt); pose(p, "walk", t, a.member.phase); continue; }
          if (a.state === "going") {
            Object.assign(a, { state: "out", timer: 90 + Math.random() * 180 });
            // In the corner, facing into the room.
            p.group.rotation.y = a.corner ? Math.PI / 4 : BREAK_SPOTS[a.spot][1];
          } else {
            const { face } = councilSeat(a.room, a.seat);
            p.group.rotation.y = face; a.state = "seat"; a.member.away = false; a.corner = false;
          }
        } else {
          pose(p, a.corner ? (a.seat % 2 ? "phoneCoffee" : "phone") : "stand", t, a.member.phase); keepUpright(p);
          a.timer -= dt;
          if (!a.corner && Math.random() < dt / 40) show(councilBubbles[a.room][a.seat], BREAK_CHAT[Math.floor(Math.random() * BREAK_CHAT.length)], 3);
          if (a.corner && (a.timer <= 0 || analystsOn)) {
            const { pos } = councilSeat(a.room, a.seat);
            Object.assign(a, { state: "back", path: [...(toCorner(a.room, a.seat) ?? []).reverse().slice(1), pos] });
            continue;
          }
          // Back at the end of the break, or at once at 09:30.
          if (a.timer <= 0 || analystsOn) {
            const exit = roomExit(a.room, a.seat), way = nav.path(BREAK_SPOTS[a.spot][0], exit.at(-1)!);
            const { pos } = councilSeat(a.room, a.seat);
            takenSpots.delete(a.spot);
            Object.assign(a, { state: "back", spot: -1, path: [...(way ?? []), ...[...exit].reverse(), pos] });
          }
        }
      }
      // Assistant routine: desk → boss (report) → desk (only while he is in).
      if (present(assistant)) assistTimer -= dt;
      if (!present(assistant)) { /* gone home, or on the way */ }
      else if (assistState === "desk") {
        pose(assistant, "type", t, 11);
        // Only when the boss is in his office (owner, 27/10/2026: not while he is at the meeting).
        if (assistTimer <= 0) {
          if (bossState === "desk" && present(bossPerson)) { assistState = "going"; assistPath.push([BOSS_X + 1.6, -7.2], [BOSS_X + 0.9, -9.5]); }
          else assistTimer = 20;
        }
      } else if (assistState === "going" && bossState !== "desk") {
        // The boss left on the way: back to the desk.
        assistState = "back"; assistPath.length = 0; assistPath.push([BOSS_X + 1.6, -7.2], ASSIST_DESK);
      } else if (assistState === "going" || assistState === "back") {
        if (assistPath.length) { walk(assistant, assistPath, reduced ? 40 : 1.5, dt); pose(assistant, "walk", t, 11); }
        else if (assistState === "going") {
          assistant.group.rotation.y = Math.PI; assistState = "talking"; assistTimer = 8;
          show(assistantBubble, `Chefe, ${tip}`, 4.5);
          window.setTimeout(() => { if (bossState === "desk") show(bossBubble, "Ótimo, anotado. Vamos acompanhar.", 3); }, 4600);
        } else { assistant.group.rotation.y = Math.PI; assistState = "desk"; assistTimer = 45 + Math.random() * 30; }
      } else {
        pose(assistant, "stand", t, 11);
        if (assistTimer <= 0) { assistState = "back"; assistPath.push([BOSS_X + 1.6, -7.2], ASSIST_DESK); }
      }
      // Resting agents move on to another activity every 25 to 45 s.
      for (const r of people.values()) {
        if (!r.rest || r.path.length || !present(r)) continue;
        r.rest.timer -= dt;
        if (r.rest.timer > 0) continue;
        const current = r.rest.activity;
        const options = (Object.keys(REST_SPOTS) as RestActivity[]).filter((a) => a !== current && occupied[a].size < REST_SPOTS[a]);
        const next = options[Math.floor(Math.random() * options.length)];
        if (!next) { r.rest.timer = 10; continue; }
        releaseSpot(current, r.rest.spot);
        const spot = freeSpot(next);
        if (spot < 0) { occupied[current].add(r.rest.spot); r.rest.timer = 10; continue; }
        r.rest = { activity: next, spot, timer: 25 + Math.random() * 20 };
        setTarget(r, restSlot(next, spot), `REST:${next}:${spot}`, false);
        const says = REST_SAYS[next], bubbleEl = r.bubbleEl;
        if (says) window.setTimeout(() => { if (bubbleEl.hidden && !meetingNow) show(bubbleEl, says[Math.floor(Math.random() * says.length)], 3); }, 7000);
      }
      // Councils: the specialists speak in turn about the stock on the screen, then the agent decides.
      roomAgents.forEach((agent, room) => {
        const talk = roomTalk[room];
        // The analysts answer only an agent sitting with them in the room, in working hours (owner,
        // 27/10/2026); never during the team meeting, on their breaks or while the agent is on its way.
        const visitor = agent && people.get(agent.id);
        if (!agent?.debate || meetingNow || !working || !visitor || !present(visitor) || visitor.zone !== "MEETING" || visitor.path.length) { talk.agentId = ""; return; }
        if (talk.agentId !== agent.id) { talk.agentId = agent.id; talk.turn = 0; talk.timer = 0; }
        talk.timer -= dt;
        if (talk.timer > 0) return;
        talk.timer = 3.6;
        const opinions = agent.debate.opinions;
        if (talk.turn < opinions.length) {
          const o = opinions[talk.turn], el = councilBubbles[room][SPEAKER[o.role]];
          const seated = analysts.find((x) => x.room === room && x.seat === SPEAKER[o.role])?.state === "seat";
          if (el && seated) show(el, `${o.role}: ${o.text.length > 56 ? `${o.text.slice(0, 54)}…` : o.text}`, 3.4, `speech-bubble council ${o.vote.toLowerCase()}`);
        } else {
          const walker = people.get(agent.id);
          if (walker) show(walker.bubbleEl, agent.debate.summary, 3.4);
        }
        talk.turn = (talk.turn + 1) % (opinions.length + 2);
      });
      // Resting agents chat now and then about their own stock (real numbers).
      chatTimer -= dt;
      if (chatTimer <= 0) {
        chatTimer = 8 + Math.random() * 6;
        const resting = [...people.values()].filter((r) => r.zone && REST_ZONES.includes(r.zone) && !r.path.length && r.bubbleEl.hidden && present(r));
        const r = resting[Math.floor(Math.random() * resting.length)];
        const agent = r && latest.get(r.group.userData.agentId as string);
        if (r && agent && !meetingNow) show(r.bubbleEl, chatLine(agent), 4);
      }
      // Supervisor: to the end of the meeting table after the close; otherwise the patrol (while she is in).
      if (present(supervisor)) {
      if (meetingNow && supState === "patrol") { supState = "going"; supPath.length = 0; patrolWait = 0; supPath.push(...toMeeting([supervisor.group.position.x, supervisor.group.position.z], SUPERVISOR_SEAT)); }
      if (!meetingNow && supState !== "patrol") { supState = "patrol"; supPath.length = 0; supPath.push([SUPERVISOR_SEAT[0], -7.2], [MEETING_DOOR, -7.2], [MEETING_DOOR, CORRIDOR_Z]); }
      if (supState !== "patrol") {
        if (supPath.length) { walk(supervisor, supPath, reduced ? 40 : 1.6, dt); pose(supervisor, "walk", t, 3); }
        else { supState = "meeting"; supervisor.group.rotation.y = -Math.PI / 2; pose(supervisor, "talk", t, 3); }
      } else if (supPath.length) { walk(supervisor, supPath, reduced ? 40 : 1.6, dt); pose(supervisor, "walk", t, 3); }
      else if (patrolWait > 0) { patrolWait -= dt; pose(supervisor, "stand", t, 3); }
      else {
        const stop = patrol[patrolIndex % patrol.length];
        if (stop.face !== undefined) supervisor.group.rotation.y = stop.face;
        if (stop.desk !== undefined && performance.now() > supTalkUntil) {
          const agent = desks[stop.desk].agent, here = agent && people.get(agent.id);
          if (agent && here) say(here.zone === "DESK" ? `Tudo certo, ${agent.name}?` : here.zone === "MEETING" ? `${agent.name} está no conselho.`
            : `${agent.name} descansando: sem trabalho agora.`, 2.6);
        }
        patrolIndex++;
        supPath.push(patrol[patrolIndex % patrol.length].at); patrolWait = stop.wait ?? 0;
      }
      }
      if (!supBubbleEl.hidden && performance.now() > supTalkUntil) supBubbleEl.hidden = true;
      if (fp) {
        // First person: W A S D (or arrows) move the boss, the mouse turns the head; walls, furniture and people block.
        const f: V2 = [Math.sin(yaw), Math.cos(yaw)], right: V2 = [-Math.cos(yaw), Math.sin(yaw)];
        let mx = 0, mz = 0;
        if (keys.has("w") || keys.has("arrowup")) { mx += f[0]; mz += f[1]; }
        if (keys.has("s") || keys.has("arrowdown")) { mx -= f[0]; mz -= f[1]; }
        if (keys.has("d") || keys.has("arrowright")) { mx += right[0]; mz += right[1]; }
        if (keys.has("a") || keys.has("arrowleft")) { mx -= right[0]; mz -= right[1]; }
        const len = Math.hypot(mx, mz), pos = bossPerson.group.position;
        if (len > 0) {
          const step = (3.2 * dt) / len;
          const hitsPerson = (x: number, z: number) => [...people.values()].some((r) => Math.hypot(r.group.position.x - x, r.group.position.z - z) < 0.55)
            || staff.some((s) => s !== bossStaff && Math.hypot(s.person.group.position.x - x, s.person.group.position.z - z) < 0.55)
            || Math.hypot(supervisor.group.position.x - x, supervisor.group.position.z - z) < 0.55 || Math.hypot(assistant.group.position.x - x, assistant.group.position.z - z) < 0.55;
          const nx = pos.x + mx * step, nz = pos.z + mz * step;
          if (!nav.blocks(nx, pos.z, 0.3) && !hitsPerson(nx, pos.z)) pos.x = nx;
          if (!nav.blocks(pos.x, nz, 0.3) && !hitsPerson(pos.x, nz)) pos.z = nz;
        }
        const eye = 2.05, bob = len > 0 && !reduced ? Math.sin(t * 9) * 0.03 : 0;
        camera.position.set(pos.x, eye + bob, pos.z);
        camera.lookAt(pos.x + f[0] * Math.cos(pitch), eye + bob + Math.sin(pitch), pos.z + f[1] * Math.cos(pitch));
        for (const w of walls) { w.mesh.scale.y = 1; for (const item of w.items) item.visible = true; }
      } else {
        panByKeys(dt);
        followFocus(dt);
        controls.update();
        cutaway(dt);
      }
      renderer.render(scene, camera);
      labels.render(scene, camera);
      frame = requestAnimationFrame(tick);
    };
    const startLoop = () => {
      if (!running && inView && pageVisible) {
        running = true;
        lastFrameAt = 0;
        frame = requestAnimationFrame(tick);
      }
    };
    const stopLoop = () => {
      running = false;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    };
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      if (inView) startLoop(); else stopLoop();
    });
    const onVisibilityChange = () => {
      pageVisible = !document.hidden;
      if (pageVisible) startLoop(); else stopLoop();
    };
    visibilityObserver.observe(el);
    document.addEventListener("visibilitychange", onVisibilityChange);

    api.current = {
      sync, tv: updateTv, tip: (text) => { tip = text; drawAssistantPc(text); },
      sound: (on) => { soundOn = on; if (on) unlockAudio(); else { stopAmbience?.(); stopAmbience = null; } },
      night: setNightTarget,
      focus: setFocus,
      reset: () => { firstPerson(false); camera.position.copy(home).multiplyScalar(el.clientWidth / el.clientHeight < 1.2 ? 1.45 : 1); controls.target.set(0, 0, 0.3); },
      firstPerson,
    };
    return () => {
      cancelAnimationFrame(frame);
      visibilityObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      observer.disconnect();
      labels.domElement.removeEventListener("pointerdown", onDown);
      labels.domElement.removeEventListener("pointerup", onUp);
      labels.domElement.removeEventListener("mousedown", noAutoScroll);
      labels.domElement.removeEventListener("auxclick", noAutoScroll);
      window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur); document.removeEventListener("mousemove", onLook);
      if (document.pointerLockElement === labels.domElement) document.exitPointerLock();
      controls.dispose(); pmrem.dispose();
      stopAmbience?.();
      void audio?.close();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { (m as THREE.MeshBasicMaterial).map?.dispose(); m.dispose(); });
        }
      });
      renderer.dispose();
      el.replaceChildren();
      api.current = null;
    };
  }, []);

  useEffect(() => { api.current?.sync(agents, selected, boss, meeting); }, [agents, selected, boss, meeting]);
  useEffect(() => { api.current?.tv(tvHeadline, tvLines); }, [tvHeadline, tvLines]);
  useEffect(() => { if (assistantTip) api.current?.tip(assistantTip); }, [assistantTip]);
  useEffect(() => { api.current?.firstPerson(firstPerson); }, [firstPerson]);
  useEffect(() => {
    api.current?.night(night);
    try { localStorage.setItem(CITY_NIGHT_STORAGE_KEY, night ? "1" : "0"); } catch { /* storage blocked */ }
  }, [night]);
  useEffect(() => {
    api.current?.sound(sound);
    try { localStorage.setItem("atlas-office-sound", sound ? "on" : "off"); } catch { /* storage blocked */ }
  }, [sound]);

  if (failed) return <OfficeMap agents={agents} tvHeadline={tvHeadline} selected={selected} onSelect={onSelect} />;
  return (
    <div className={`office3d ${expanded ? "is-expanded" : ""}`}>
      <div ref={host} className="office3d-canvas" role="img"
        aria-label={`Escritório 3D com ${agents.length} IAs. ${agents.map((a) => `${a.name}: ${a.activity}`).join(" ")}`} />
      {/* Owner, 26/10/2026: the status dots always in the bottom corner; sound and centre top right. */}
      <div className="office3d-top">
        {buildingLink && <Link className="office3d-map-link" href={`/predio?andar=${FLOOR}`} title="Voltar ao mapa do prédio ATLAS para escolher outro escritório">
          <Building size={16} /> Trocar de escritório
        </Link>}
        <button type="button" className={`icon-button secondary ${firstPerson ? "active" : ""}`} onClick={() => { setFocused(null); setFirstPerson((on) => !on); }} aria-pressed={firstPerson}
          aria-label={firstPerson ? "Sair do modo Chefe" : "Andar pelo escritório como o Chefe"} title={firstPerson ? "Sair do modo Chefe" : "Andar como o Chefe"}>
          <PersonStanding size={18} />
        </button>
        <button type="button" className="icon-button secondary" onClick={() => setNightMode((on) => !on)} aria-pressed={night} aria-label={night ? "Mudar escritório para dia" : "Mudar escritório para noite"} title={night ? "Mudar para dia" : "Mudar para noite"}>
          {night ? <Moon size={18} /> : <Sun size={18} />}
        </button>
        <button type="button" className="icon-button secondary" onClick={() => { setFocused(null); setFirstPerson(false); api.current?.reset(); }} aria-label="Centralizar o escritório" title="Centralizar">
          <LocateFixed size={18} />
        </button>
        <button type="button" className="icon-button secondary" onClick={() => {
          const root = host.current?.parentElement;
          if (expanded) setExpanded(false);
          else if (document.fullscreenElement === root) void document.exitFullscreen();
          else void root?.requestFullscreen();
        }} aria-pressed={fullscreen || expanded} aria-label={fullscreen || expanded ? "Sair da tela cheia" : "Maximizar escritório"} title={fullscreen || expanded ? "Sair da tela cheia (ver as informações)" : "Maximizar escritório"}>
          {fullscreen || expanded ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
        </button>
        <button type="button" className="icon-button secondary" onClick={() => setSound((on) => !on)} aria-pressed={sound}
          aria-label={sound ? "Desligar o som do escritório" : "Ligar o som do escritório"} title={sound ? "Som ligado" : "Som desligado"}>
          {sound ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
      </div>
      <FocusCard ref={card} agent={agents.find((a) => a.id === focused) ?? null} onClose={() => setFocused(null)} />
      {firstPerson && <div className="office3d-fp-hint" role="status">
        Você é o Chefe · <b>W A S D</b> para andar · clique na tela e mexa o mouse para olhar · <b>Esc</b> solta o mouse · clique no bonequinho para sair
      </div>}
      <div className="office3d-legend" aria-label="Legenda das bolinhas" title="Arraste ou W A S D para mover · botão do meio para girar · rodinha para aproximar · passe o mouse numa pessoa para ver os detalhes">
        <span><i className="status-dot own" /> tem ações</span><span><i className="status-dot buy" /> vai comprar</span>
        <span><i className="status-dot council" /> no conselho ou reunião</span><span><i className="status-dot wait" /> esperando</span>
        <span><i className="status-dot closed" /> bolsa fechada</span>
      </div>
    </div>
  );
}
