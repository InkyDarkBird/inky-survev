import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { math } from "../../../shared/utils/math.ts";
import { util } from "../../../shared/utils/util.ts";
import { Config } from "../config.ts";
import type { Player } from "./objects/player.ts";

const ENABLED = process.env.MELEE_LOG === "1";
const FLUSH_INTERVAL_MS = 5000;

interface MeleeSwingStartEntry {
    event: "swing_start";
    ts: number;
    gameTime: number;
    gameId: string;
    playerId: number;
    name: string | null;
    ipHash: string | null;
    weapon: string;
    nearestEnemyDist: number | null;
    angularError: number | null;
}

interface MeleeDamageEntry {
    event: "damage";
    ts: number;
    gameTime: number;
    gameId: string;
    playerId: number;
    name: string | null;
    ipHash: string | null;
    weapon: string;
    hitPlayer: boolean;
}

type MeleeLogEntry = MeleeSwingStartEntry | MeleeDamageEntry;

const buffer: string[] = [];
let dirCreated = false;
let flushing = false;

function getLogDir(): string {
    return process.env.MELEE_LOG_DIR || "logs";
}

function getLogFilePath(): string {
    return path.join(getLogDir(), "melee.jsonl");
}

function hashIp(ip: string | undefined): string | null {
    if (!ip) return null;
    return createHash("sha256")
        .update(Config.secrets.SURVEV_IP_SECRET + ip)
        .digest("hex");
}

function findNearestEnemy(
    player: Player,
): { dist: number; angularError: number } | undefined {
    const livingPlayers = player.game.playerBarn.livingPlayers;
    let nearest: Player | undefined;
    let minDistSq = Infinity;

    for (let i = 0; i < livingPlayers.length; i++) {
        const other = livingPlayers[i];
        if (other.__id === player.__id || other.dead) continue;
        if (other.teamId === player.teamId) continue;
        if (!util.sameLayer(other.layer, player.layer)) continue;

        const dx = other.pos.x - player.pos.x;
        const dy = other.pos.y - player.pos.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDistSq) {
            minDistSq = distSq;
            nearest = other;
        }
    }

    if (!nearest) return undefined;

    const dx = nearest.pos.x - player.pos.x;
    const dy = nearest.pos.y - player.pos.y;
    const dirAngle = Math.atan2(player.dir.y, player.dir.x);
    const enemyAngle = Math.atan2(dy, dx);

    return {
        dist: Math.sqrt(minDistSq),
        angularError: math.angleDiff(dirAngle, enemyAngle),
    };
}

function enqueue(entry: MeleeLogEntry): void {
    buffer.push(`${JSON.stringify(entry)}\n`);
}

async function flush(): Promise<void> {
    if (!ENABLED || flushing || buffer.length === 0) return;
    flushing = true;
    const chunk = buffer.splice(0).join("");
    try {
        const dir = getLogDir();
        if (!dirCreated) {
            await fs.promises.mkdir(dir, { recursive: true });
            dirCreated = true;
        }
        await fs.promises.appendFile(getLogFilePath(), chunk, "utf8");
    } catch (err) {
        console.error("Failed to flush melee log:", err);
    } finally {
        flushing = false;
    }
}

function flushSync(): void {
    if (!ENABLED || buffer.length === 0) return;
    const chunk = buffer.splice(0).join("");
    try {
        const dir = getLogDir();
        if (!dirCreated) {
            fs.mkdirSync(dir, { recursive: true });
            dirCreated = true;
        }
        fs.appendFileSync(getLogFilePath(), chunk, "utf8");
    } catch (err) {
        console.error("Failed to flush melee log on exit:", err);
    }
}

if (ENABLED) {
    const timer = setInterval(() => {
        void flush();
    }, FLUSH_INTERVAL_MS);
    timer.unref();
    process.on("exit", flushSync);
    console.log("[meleeLogger] enabled, writing to", path.resolve(getLogFilePath()));
}

export const meleeLogger = {
    enabled: ENABLED,

    logSwingStart(player: Player, weapon: string, maxDist: number): boolean {
        if (!ENABLED) return false;
        const nearest = findNearestEnemy(player);
        if (!nearest || nearest.dist > maxDist) return false;
        enqueue({
            event: "swing_start",
            ts: Date.now(),
            gameTime: player.game.timeRunning,
            gameId: player.game.id,
            playerId: player.__id,
            name: player.name,
            ipHash: hashIp(player.client?.ip),
            weapon,
            nearestEnemyDist: nearest.dist,
            angularError: nearest.angularError,
        });
        return true;
    },

    logDamage(player: Player, weapon: string, hitPlayer: boolean): void {
        if (!ENABLED) return;
        enqueue({
            event: "damage",
            ts: Date.now(),
            gameTime: player.game.timeRunning,
            gameId: player.game.id,
            playerId: player.__id,
            name: player.name,
            ipHash: hashIp(player.client?.ip),
            weapon,
            hitPlayer,
        });
    },
};
