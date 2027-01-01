import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { MediaDropzone } from "./media-dropzone";

it("012: the file picker button includes the visible hint and the input keeps its own label", () => {
  render(
    <MediaDropzone
      id="photo"
      accept={["image/png"]}
      maxBytes={1024}
      onFileChange={() => undefined}
      labels={{
        prompt: "Выберите файл",
        hint: "PNG до 1 КБ",
        remove: "Убрать",
        previewAlt: "Фото",
      }}
    />,
  );
  expect(screen.getByRole("button")).toHaveAccessibleName(
    "Выберите файл PNG до 1 КБ",
  );
  expect(screen.getByLabelText("Выберите файл")).toHaveAttribute(
    "type",
    "file",
  );
});
