import { Module } from "@nestjs/common";
import { loadEnv } from "../config/env.schema.js";
import {
  CentrifugoChatGateway,
  resolveRoomChatConfig,
  type RoomChatConfig,
} from "./chat.gateway.js";
import { ROOM_CHAT_CONFIG } from "./room-channel.tokens.js";

/**
 * The live channel of a room: the one Centrifugo gateway and its configuration.
 * A module of its own because both `RoomModule` (chat, presence count) and
 * `EventPollsModule` (`poll-state`, 052 EARS-5) publish, and the room imports
 * the polls.
 */
@Module({
  providers: [
    CentrifugoChatGateway,
    {
      provide: ROOM_CHAT_CONFIG,
      useFactory: (): RoomChatConfig | null => resolveRoomChatConfig(loadEnv()),
    },
  ],
  exports: [CentrifugoChatGateway],
})
export class RoomChannelModule {}
