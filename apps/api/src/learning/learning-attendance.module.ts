import { Module } from "@nestjs/common";
import {
  LearningAttendanceProducer,
  LearningEventBus,
} from "@ds/learning/server";
import { PointsEngine } from "../points/engine/points-engine.service.js";
import { PointsModule } from "../points/points.module.js";

/**
 * 024 EARS-3, EARS-63 (#4198) — the producer of the attendance facts, apart
 * from {@link LearningModule}: the room (an event's end) and the registration
 * module (an attendance mark) write through it, and `LearningModule` itself
 * depends on both through the doctor events feed. It also owns the process's
 * one {@link LearningEventBus}, so every completion is published to the same
 * subscribers whichever path caused it.
 */
@Module({
  imports: [PointsModule],
  providers: [
    LearningEventBus,
    {
      provide: LearningAttendanceProducer,
      inject: [PointsEngine, LearningEventBus],
      useFactory: (points: PointsEngine, events: LearningEventBus) =>
        new LearningAttendanceProducer({
          points: { record: (tx, fact) => points.record(tx, fact) },
          events,
        }),
    },
  ],
  exports: [LearningEventBus, LearningAttendanceProducer],
})
export class LearningAttendanceModule {}
