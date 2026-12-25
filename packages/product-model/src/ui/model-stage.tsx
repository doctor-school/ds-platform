"use client";

import type { CSSProperties, ReactNode } from "react";

import { SCENE_BLUE } from "../assets";
import { PAGE_COPY } from "../copy";
import styles from "./model-stage.module.css";

export interface ModelStageProps {
  readonly assetsPath: string;
  readonly poster: ReactNode;
  readonly story: ReactNode;
}

export function ModelStage({ poster, story }: ModelStageProps) {
  return (
    <>
      <section
        data-testid="product-model-stage"
        data-state="text"
        className={`${styles.stage} text-hero-foreground`}
        style={{ "--model-ground": SCENE_BLUE } as CSSProperties}
      >
        <div>{poster}</div>
        <div className={styles.intro}>
          <h1 className={styles.heading}>{PAGE_COPY.heading}</h1>
          <p className={styles.lead}>{PAGE_COPY.lead}</p>
        </div>
        <p className={styles.label}>{PAGE_COPY.label}</p>
      </section>
      <div>{story}</div>
    </>
  );
}
