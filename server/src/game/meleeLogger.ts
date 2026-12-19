import { mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { Config } from "../config.ts";
import type { Player } from "./objects/player.ts";
import { v2 } from "../../../shared/utils/v2.ts";
import { util } from "../../../shared/utils/util.ts";
import { math } from "../../../shared/utils/math.ts";
import { GameObjectDefs } from "../../../shared/defs/register.ts";

const ENABLED = process.env.MELEE_LOG === "1";
// allow detection of near misses
const REACH_MARGIN = 2;
const DIR = "logs";
const FILE = join(DIR, "melee.jsonl");

function hashIp(ip: string | undefined): string | null {
    if (!ip) return null;
    return createHash("sha256").update(Config.secrets.SURVEV_IP_SECRET + ip).digest("hex");
}

interface SwingStartEntry {
    event: "swing_start";
    timestamp: number;
    gameId: string;
    gameTime: number;
    playerId: number;
    ipHash: string | null;
    playerName: string;
    weapon: string;
    nearestEnemyDist: number;
    angularError: number;
}

interface SwingHitEntry {
    event: "swing_hit";
    timestamp: number;
    gameId: string;
    gameTime: number;
    playerId: number;
    enemyIds: number[];
}

export class MeleeLogger {
    private buffer: string[] = [];

    constructor() {
        if (ENABLED) {
            mkdirSync(DIR, { recursive: true });
            setInterval(() => {
                this.flush();
            }, 5000).unref();
            process.on("exit", () => {
                this.flush();
            });
        }
    }
    
    flush() {
        if (this.buffer.length === 0) {
            return;
        }
        const batch = this.buffer.splice(0);
        const text = batch.join("\n") + "\n";

        try {
            appendFileSync(FILE, text);
        } catch (err) {
            // batch is not recovered in order to prevent memory from growing if the melee logs cannot be written
            console.error("Melee log write failed:", err);
        }
    }

    logSwingStart(player: Player): boolean {
        if (!ENABLED) return false;

        let nearest: Player | undefined;
        let nearestDist = Infinity;
        const weapon = player.activeWeapon;
        const meleeDef = GameObjectDefs.typeToDef(weapon, "melee");
        const baseReach = meleeDef.attack.offset.x + (player.scale - 1) + meleeDef.attack.rad + REACH_MARGIN;

        for (const other of player.game.playerBarn.livingPlayers) {
            if (!util.sameLayer(other.layer, player.layer)) continue;
            if (other.teamId === player.teamId) continue;
            if (other.__id === player.__id) continue;

            const dist = v2.length(v2.sub(player.pos, other.pos));
            const reach = baseReach + other.rad;
            
            if (dist > reach) continue;

            if (dist < nearestDist) {
                nearestDist = dist;
                nearest = other;
            }
        }
        // ignore swings where there is no enemy in range
        if (!nearest) return false;

        const aim = Math.atan2(player.dir.y, player.dir.x);
        const enemyAngle = Math.atan2(nearest.pos.y - player.pos.y, nearest.pos.x - player.pos.x);
        const error = math.angleDiff(aim, enemyAngle);

        const hash = hashIp(player.client?.ip);

        const entry: SwingStartEntry = {
            event: "swing_start",
            timestamp: Date.now(),
            gameId: player.game.id,
            gameTime: player.game.timeRunning,
            playerId: player.__id,
            ipHash: hash,
            playerName: player.name,
            weapon: weapon,
            nearestEnemyDist: nearestDist,
            angularError: error,
        };
        
        const line = JSON.stringify(entry);
        this.buffer.push(line);
        return true;
    }

    logSwingHit(player: Player, enemyIds: number[]): void {
        if (!ENABLED) return;

        const entry: SwingHitEntry = {
            event: "swing_hit",
            timestamp: Date.now(),
            gameId: player.game.id,
            gameTime: player.game.timeRunning,
            playerId: player.__id,
            enemyIds: enemyIds,
        };

        const line = JSON.stringify(entry);
        this.buffer.push(line);
    }
}

export const meleeLogger = new MeleeLogger();