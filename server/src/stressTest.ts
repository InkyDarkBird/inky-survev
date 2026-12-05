import type { MeleeDef } from "../../shared/defs/gameObjects/meleeDefs.ts";
import { GameObjectDefs } from "../../shared/defs/register.ts";
import { GameConfig, WeaponSlot } from "../../shared/gameConfig.ts";
import { type Connection, WebsocketConnection } from "../../shared/net/connection.ts";
import * as net from "../../shared/net/net.ts";
import { type ObjectData, ObjectType } from "../../shared/net/objectSerializeFns.ts";
import type { FindGameBody, FindGameResponse } from "../../shared/types/api.ts";
import { Bot } from "../../shared/utils/bot.ts";
import { util } from "../../shared/utils/util.ts";
import { Config } from "./config.ts";

class MeleeLockBot extends Bot {
    playerId = 0;
    curWeapIdx = WeaponSlot.Melee;
    playerTeams = new Map<number, number>();

    constructor(id: number, connection: Connection, joinToken: string) {
        super(id, connection, joinToken, `MELEE_BOT_${id}`);
        this.angularSpeed = 0;
    }

    override onMsg(type: number, stream: net.BitStream): void {
        switch (type) {
            case net.MsgType.Joined: {
                const msg = new net.JoinedMsg();
                msg.deserialize(stream);
                this.emotes = msg.emotes;
                this.playerId = msg.playerId;
                break;
            }
            case net.MsgType.Update: {
                const msg = new net.UpdateMsg();
                msg.deserialize(stream, this.objectCreator);

                if (msg.activePlayerIdDirty) {
                    this.playerId = msg.activePlayerId;
                }
                if (msg.activePlayerData.weapsDirty) {
                    this.weapons = msg.activePlayerData.weapons;
                    this.curWeapIdx = msg.activePlayerData.curWeapIdx;
                }

                for (let i = 0; i < msg.playerInfos.length; i++) {
                    const info = msg.playerInfos[i];
                    this.playerTeams.set(info.playerId, info.teamId);
                }
                for (let i = 0; i < msg.deletedPlayerIds.length; i++) {
                    this.playerTeams.delete(msg.deletedPlayerIds[i]);
                }

                for (let i = 0; i < msg.delObjIds.length; i++) {
                    this.objectCreator.deleteObj(msg.delObjIds[i]);
                }
                for (let i = 0; i < msg.fullObjects.length; i++) {
                    const obj = msg.fullObjects[i];
                    this.objectCreator.updateObjFull(obj.__type, obj.__id, obj);
                }
                for (let i = 0; i < msg.partObjects.length; i++) {
                    const obj = msg.partObjects[i];
                    this.objectCreator.updateObjPart(obj.__id, obj);
                }
                break;
            }
            default: {
                super.onMsg(type, stream);
                break;
            }
        }
    }

    private findNearestPlayer(selfData: ObjectData<ObjectType.Player>):
        | {
            data: ObjectData<ObjectType.Player>;
            dist: number;
        }
        | undefined
    {
        const myTeam = this.playerTeams.get(this.playerId);
        let nearest:
            | {
                data: ObjectData<ObjectType.Player>;
                dist: number;
            }
            | undefined;
        let minDistSq = Infinity;

        for (const key in this.objectCreator.idToObj) {
            const obj = this.objectCreator.idToObj[key];
            if (obj.__type !== ObjectType.Player || obj.__id === this.playerId) continue;

            const data = obj.data as ObjectData<ObjectType.Player>;
            if (data.dead) continue;
            if (myTeam !== undefined && this.playerTeams.get(obj.__id) === myTeam) continue;

            const dx = data.pos.x - selfData.pos.x;
            const dy = data.pos.y - selfData.pos.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < minDistSq) {
                minDistSq = distSq;
                nearest = {
                    data,
                    dist: Math.sqrt(distSq),
                };
            }
        }

        return nearest;
    }

    override updateInputs(): void {
        if (this.curWeapIdx !== WeaponSlot.Melee && !this.inputs.includes(GameConfig.Input.EquipMelee)) {
            this.inputs.push(GameConfig.Input.EquipMelee);
        }

        const selfObj = this.playerId ? this.objectCreator.getObjById(this.playerId) : undefined;
        if (!selfObj || selfObj.__type !== ObjectType.Player) {
            return;
        }
        const selfData = selfObj.data as ObjectData<ObjectType.Player>;
        if (selfData.dead) {
            return;
        }

        const nearest = this.findNearestPlayer(selfData);
        if (!nearest) {
            const isStationary = !this.moving.up && !this.moving.down && !this.moving.left && !this.moving.right;
            if (isStationary || Math.random() < 0.02 * tickScale) {
                super.updateInputs();
                this.inputs.length = 0;
            }
            this.shootStart = false;
            this.interact = false;
            return;
        }

        const dx = nearest.data.pos.x - selfData.pos.x;
        const dy = nearest.data.pos.y - selfData.pos.y;
        const dist = nearest.dist;

        if (dist > 0) {
            this.angle = Math.atan2(dy, dx);
        }

        if (dist > 0.5) {
            const nx = dx / dist;
            const ny = dy / dist;
            this.moving.right = nx > 0.38;
            this.moving.left = nx < -0.38;
            this.moving.up = ny > 0.38;
            this.moving.down = ny < -0.38;
        } else {
            this.moving.up = false;
            this.moving.down = false;
            this.moving.left = false;
            this.moving.right = false;
        }

        const meleeType = this.weapons[WeaponSlot.Melee]?.type || "fists";
        const meleeDef = GameObjectDefs.typeToDefSafe(meleeType) as MeleeDef | undefined;
        const selfScale = selfData.scale || 1;
        const targetScale = nearest.data.scale || 1;
        const meleeOffset = meleeDef ? meleeDef.attack.offset.x + (selfScale - 1) : 1.35;
        const meleeRad = meleeDef ? meleeDef.attack.rad : 0.9;
        const attackRange = meleeOffset + meleeRad + targetScale * GameConfig.player.radius;

        this.shootStart = dist <= attackRange && Boolean(util.sameLayer(nearest.data.layer, selfData.layer));
    }
}

const tickIntervalMs = 1000 / Config.gameTps;
const tickScale = tickIntervalMs / 30;

function createBot(id: number, connection: Connection, joinToken: string): Bot {
    if (Math.random() < 0.5) {
        const bot = new Bot(id, connection, joinToken, `BOT_${id}`);
        bot.angularSpeed *= tickScale;
        return bot;
    }
    return new MeleeLockBot(id, connection, joinToken);
}

const config = {
    address: Config.gameServer.apiServerUrl,
    region: Config.gameServer.thisRegion,
    gameModeIdx: 0,
    botCount: 10,
    joinDelay: 100,
};
const bots = new Set<Bot>();
let allBotsJoined = false;

setInterval(() => {
    for (const bot of bots) {
        if (bot instanceof MeleeLockBot || Math.random() < 0.02 * tickScale) {
            bot.updateInputs();
        }

        bot.sendInputs();

        if (bot.disconnect) {
            bots.delete(bot);
        }
    }

    if (bots.size === 0 && allBotsJoined) {
        console.log("All bots died or disconnected, exiting.");
        process.exit();
    }
}, tickIntervalMs);

for (let i = 1; i <= config.botCount; i++) {
    const response = (await (
        await fetch(`${config.address}/api/find_game_v2`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify(
                {
                    region: config.region,
                    autoFill: true,
                    gameModeIdx: config.gameModeIdx,
                    playerCount: 1,
                    version: GameConfig.protocolVersion,
                    zones: [config.region],
                } satisfies FindGameBody,
            ),
        })
    ).json()) as FindGameResponse;
    if (response.type !== "success") {
        console.log("Failed finding game, error:", response);
        continue;
    }
    const con = new WebsocketConnection(response.res.urls[0]);
    const bot = createBot(i, con, response.res.joinToken);
    bots.add(bot);

    await Promise.all([
        new Promise(resolve => {
            setTimeout(resolve, config.joinDelay);
        }),
        bot.connectPromise,
    ]);
}

allBotsJoined = true;
