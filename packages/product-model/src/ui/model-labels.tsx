import { CIRCLES, PEOPLE, PLACES, SCHOOLS } from "../copy";
import { isLastStep, PLACE_IDS, type PlaceId, type View } from "../model/view";
import styles from "./model-stage.module.css";
import { circleKey, type NameTags, schoolKey } from "./name-tags";

export interface ModelLabelsProps {
  readonly view: View;
  readonly tags: NameTags;
  readonly onOpen: (place: PlaceId, event: React.MouseEvent) => void;
}

/** The names a view has (053 EARS-3…EARS-5); `NameTags` puts them in place. */
export function ModelLabels({ view, tags, onOpen }: ModelLabelsProps) {
  const places =
    view.kind === "whole"
      ? PLACE_IDS
      : view.kind === "person"
        ? PEOPLE[view.person].places
        : [];
  return (
    <>
      {PLACE_IDS.filter((id) => places.includes(id)).map((id) => (
        <button
          key={id}
          ref={tags.ref(id)}
          type="button"
          data-place={id}
          className={`${styles.name} ${styles.place} cursor-pointer hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current active:underline`}
          onClick={(event) => onOpen(id, event)}
        >
          {PLACES[id].name}
        </button>
      ))}
      {places.length > 0 &&
        CIRCLES.map(({ site, name }, index) => (
          <p
            key={site}
            ref={tags.ref(circleKey(index))}
            data-circle={index}
            className={`${styles.name} ${styles.beside}`}
          >
            <span className={styles.site}>
              {site.split(/(?<=^academy\.)/).map((line, at) => (
                <span key={line}>
                  {at > 0 && <br />}
                  {line}
                </span>
              ))}
            </span>
            <span className={styles.circle}>{name}</span>
          </p>
        ))}
      {isLastStep(view) &&
        SCHOOLS.map((school, index) => (
          <p
            key={school}
            ref={tags.ref(schoolKey(index))}
            data-school={index}
            className={`${styles.name} ${styles.beside}`}
          >
            {school}
          </p>
        ))}
    </>
  );
}
