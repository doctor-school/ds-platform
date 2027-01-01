import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { ExpertProjects } from "./expert-sections";

it("031 EARS-7: the project link includes the label, title, role and output, without the decorative emblem", () => {
  render(
    <ExpertProjects
      projectPage="/projects"
      projects={[
        {
          slug: "school",
          title: "Школа",
          role: "curator",
          outputs: ["Курс", "Эфиры"],
        },
      ]}
    />,
  );
  expect(screen.getByRole("link")).toHaveAccessibleName(
    "Проект Школа Куратор курс · эфиры",
  );
});
