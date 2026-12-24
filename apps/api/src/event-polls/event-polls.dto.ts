import { createZodDto } from "nestjs-zod";
import {
  CreateEventPollRequestSchema,
  EventPollAdminListSchema,
  EventPollAdminSchema,
  EventPollDeletedSchema,
  EventPollRefusalSchema,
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
