import { mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";

const ENABLED = process.env.MELEE_LOG === "1";
const DIR = "logs";
const FILE = join(DIR, "melee.jsonl");

export class MeleeLogger {
    private buffer: string[] = [];

    constructor() {
        if (ENABLED) {
            mkdirSync(DIR, { recursive: true });
            setInterval(() => {
                this.flush();
            }, 5000);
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
            // batch is not recovered in order prevent memory from growing if the melee logs cannot be written=
            console.error("Melee log write failed:", err);
        }
    }

    logSwingStart() {
        const entry = { event: "swing_start", game_id: 0, ip: 0, player_name: "", weapon: "fists", dist: 2.8};
        const line = JSON.stringify(entry);
        this.buffer.push(line);
    }

    logSwingDamage() {
        const entry = { event: "swing_hit", game_id: 0, ip: 0, player_name: "", weapon: "fists", dist: 2.8, angularError: 1, playerHit: false}
    }
}

/*
swingStart fields:
event: states that this is start of swing
game_id: allows user to see which game this event occurred in for double-checking
game_time: allows user to see when event occurred and may allow future ML model to analyze if hit occurred too fast from last hit
player_name: allows user to double-check if correct player is being logged
ip: ip of the player in order to take moderation action quickly
weapon: allows ML model to see what weapon was used and check if hit was too perfect according to the specific properties of that weapon
distance: distance from nearest player
*/