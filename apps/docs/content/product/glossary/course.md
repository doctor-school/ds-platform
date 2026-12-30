---
title: "курс (course)"
description: "A school's study product: three modules (18 lessons) and the practical school by default, walked by the doctor as one path of steps."
lang: en
---

# курс (course)

**Bounded context:** learning · **Canonical id:** `course`

The **course** («курс») is what a doctor takes inside a school: a sequence of
modules and, after them, the practical school. By default it is **three modules of
six lessons, 18 lessons in all**. The numbers are defaults of the course settings
(023 owner decision D4), not rules: a short course may have one module, and then the
module level is hidden from the doctor (023 EARS-12).

On the doctor storefront a course is one continuous path (024 EARS-14). Its
**volume** is named in modules and lessons; the doctor's **progress** on it is
counted in steps («Пройдено 5 шагов из 20»).

**Not called:** «программа», «блок».

**Related terms:** course_module, lesson, learning_step.

**Sources:** owner decision of 2026-12-30
([#5256](https://github.com/doctor-school/ds-platform/issues/5256)); feature 023
requirements EARS-11, EARS-12
(`apps/docs/content/specs/features/023-school-and-course/`); feature 024 requirements
EARS-1, EARS-14 (`apps/docs/content/specs/features/024-learning-module-path/`).
