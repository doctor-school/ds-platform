import { createZodDto } from "nestjs-zod";
import {
  CastEventPollVoteRequestSchema,
  CreateEventPollRequestSchema,
  CurrentEventPollSchema,
  EventPollAdminListSchema,
  EventPollAdminSchema,
  EventPollDeletedSchema,
  EventPollRefusalSchema,
  EventPollVoteAckSchema,
  EventPollVoteRefusalSchema,
  OpenEventPollRequestSchema,
  UpdateEventPollRequestSchema,
} from "@ds/schemas";

export class CreateEventPollRequestDto extends createZodDto(
  CreateEventPollRequestSchema,
) {}
export class UpdateEventPollRequestDto extends createZodDto(
  UpdateEventPollRequestSchema,
) {}
export class OpenEventPollRequestDto extends createZodDto(
  OpenEventPollRequestSchema,
) {}
export class EventPollAdminDto extends createZodDto(EventPollAdminSchema) {}
export class EventPollAdminListDto extends createZodDto(
  EventPollAdminListSchema,
) {}
export class EventPollDeletedDto extends createZodDto(EventPollDeletedSchema) {}
export class EventPollRefusalDto extends createZodDto(EventPollRefusalSchema) {}
export class CurrentEventPollDto extends createZodDto(CurrentEventPollSchema) {}
export class CastEventPollVoteRequestDto extends createZodDto(
  CastEventPollVoteRequestSchema,
) {}
export class EventPollVoteAckDto extends createZodDto(EventPollVoteAckSchema) {}
export class EventPollVoteRefusalDto extends createZodDto(
  EventPollVoteRefusalSchema,
) {}
