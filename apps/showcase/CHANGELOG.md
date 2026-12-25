# @ds/showcase

## 0.2.1

### Patch Changes

- [#4785](https://github.com/doctor-school/ds-platform/pull/4785) [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 024 EARS-2 / EARS-16 / EARS-23 / EARS-28 ([#4013](https://github.com/doctor-school/ds-platform/issues/4013)): the partner of a download step, the lesson rating and the feedback on a partner's step, on the server. `POST` / `PATCH /v1/admin/learning/steps` take `partnerOrganisationId` (a live 032 organisation) on a `download` step and refuse it on any other type; the doctor step read carries `partner` (`{ name }`, the name `null` while the registry does not show it) and `lessonRating`, and its test body `everPassed` (the doctor has passed this test at any time; a submitted attempt now keeps whether it passed under the pass mark of its moment). `PUT /v1/me/learning/lessons/{lessonId}/rating` keeps one rating of one to five stars per doctor and lesson; `POST /v1/me/learning/steps/{stepId}/feedback` stores each feedback on a partner's step under its `Idempotency-Key` (a retry stores nothing new), answers `422 LEARNING_FEEDBACK_NOT_TAKEN` on any other step and `429 LEARNING_FEEDBACK_LIMIT_REACHED` past ten feedbacks of a doctor on a step within 24 hours. Staff read a lesson's feedback at `GET /v1/admin/learning/lessons/{id}/feedback`, newest first, without the doctor. `@ds/learning/client` gains `rateLesson` and `sendFeedback` and now reads a refusal's `errorCode`, so a test that cannot be started yet says so instead of showing the general failure. The golden seed holds partner downloads, ratings and feedback at volume.

  The admin lesson screen picks the partner of a download step (the course page's picker, now one shared field that names a saved partner outside its first page) and shows a refused organisation on that field; below the steps it lists the lesson's feedback a page at a time, without the doctor.

  The doctor's step screen marks a partner's material in its header («Партнёрский материал · <partner>», without the name while the registry does not show it) and asks «Как вам урок?» under a passed exit test, on the result and on a later visit, a later failed attempt included: one to five stars, the last pick wins even when made while an earlier one is being saved, a failed send restores the stored rating and says so. `@ds/design-system` gains the `StarRating` primitive (bespoke from the canvas: the `Button` variants carry an offset cast and 16 px icons), and `FEED_CARD_COPY.partner` takes a partner without a name.

  Under a partner's material the doctor opens «Оставить отзыв о материале» in place: the form says that Doctor.School staff read the feedback and the partner gets only an anonymised summary, refuses a blank text and names the 2000-character limit once it is passed, keeps the text when a send fails or the daily limit is reached, and gives way to the thanks when it is stored. A step without a partner offers none of it.

  The problem filter the 012, 024, 025, 033 and materials routes share no longer writes a failed query's parameters to the API log: it logs the error class, the SQLSTATE, the constraint, table and column names and the stack frames. The HTTP answers are unchanged.

- [#5068](https://github.com/doctor-school/ds-platform/pull/5068) [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-5, EARS-7, EARS-9, EARS-16, EARS-20 ([#3614](https://github.com/doctor-school/ds-platform/issues/3614)): the expert page opens on doctor.school at `/experts/{slug}`. It is the page of the Academy, moved to `@ds/events-storefront/expert-page` and served by both sites from a host config; the Academy page looks and works as before. On doctor.school the names of an event's speakers, of a course author in the course header and in «Автор курса», and of a school's leading expert lead to it. There a broadcast for doctors opens on doctor.school, a broadcast for experts and a project on the Academy. The site has no experts catalogue, so `/experts` answers 404 and the page has no breadcrumb and no closing block.

  `GET /v1/storefront/doctor/events/{idOrSlug}` fills `links.speakerPages`, empty before, with the address of the expert page of each speaker. In `@ds/design-system/blocks`, `ExpertProjects` requires `projectPage`, the base of the project pages.

- [#4892](https://github.com/doctor-school/ds-platform/pull/4892) [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-1…EARS-8, EARS-10, EARS-15 ([#4827](https://github.com/doctor-school/ds-platform/issues/4827)): the Academy has a page for every published expert at `/experts/{slug}`. It shows the person in the header, their broadcasts on both sites as running, upcoming and past ones with «Показать ещё», and their projects with the role in each. A section without content is absent; one that could not be read says so and offers «Повторить». The expert cards of the Academy home and the speaker names on the Academy event pages lead to it; an unknown, draft or retired expert answers the site's 404. doctor.school has no such page and its speaker names stay plain.

  New in the packages: `href` of `ExpertCard`, `ExpertHero`, `ExpertSection`, `ExpertSectionSkeleton` and `ExpertProjects` in `@ds/design-system/blocks`; `@ds/events-storefront/expert-broadcasts`, with `BlockFailed` and `RecoveredBlock` in `./block`; `ListFailed` of `@ds/listing` with an own `retry`; `singleTabStop` of `WebinarCard`.

- [#4908](https://github.com/doctor-school/ds-platform/pull/4908) [`3e096ee`](https://github.com/doctor-school/ds-platform/commit/3e096ee48dff155248caa9cf2122f4db7d70bc8a) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 031 EARS-9, EARS-11…EARS-15, EARS-17 ([#4828](https://github.com/doctor-school/ds-platform/issues/4828)): the Academy has a catalogue of all published experts at `/experts`, with a search by name, the facet «Проект», 24 cards at a time and an invitation to join. The menu and the footer of the Academy have «Эксперты», the home has «Все N экспертов», and an expert's page has a breadcrumb and a closing block that lead to the catalogue.

  In the packages: `ActionPlate`, `linkComponent` of `ExpertCard` and `catalogHref` of `ExpertHero` in `@ds/design-system/blocks`, the variant `footer-nav` of `Link`; `markCurrentSection` in the config of `@ds/storefront-shell`; a retried list of `@ds/listing` hands focus to its bar.

- [#5021](https://github.com/doctor-school/ds-platform/pull/5021) [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-15…EARS-20, EARS-26…EARS-31 ([#5006](https://github.com/doctor-school/ds-platform/issues/5006)): the Academy has a page for every partner that may be shown, at `/partners/{slug}`: who the partner is, its projects, the experts of them and «Стать инвестором». A signed-in visitor also sees the partner's events and their experts; an answer to a guest holds nothing of them. Nothing links to the page until the catalogue of partners ([#5007](https://github.com/doctor-school/ds-platform/issues/5007)).

  In the packages: `OrganisationHero`, `OrganisationMark`, `organisationMonogram` and the density `compact` of `ActionPlate` in `@ds/design-system/blocks`, where `ExpertSection` may have no line above its heading and `projectFeedCard` may leave the partner out; `@ds/events-storefront/organisation-events`; `name` of `PagedSection` in `@ds/listing`, so that several sections of one page keep their own lengths in the address.

- [#5037](https://github.com/doctor-school/ds-platform/pull/5037) [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-19, EARS-20…EARS-23, EARS-25, EARS-27, EARS-29, EARS-32 ([#5007](https://github.com/doctor-school/ds-platform/issues/5007)): the Academy has a catalogue of all partners that may be shown at `/partners`, with a search by name, the facet «Роль», 24 cards at a time and «Стать инвестором» after the list. A card holds the logo or two letters, the name, the roles, the description and the number of projects; a signed-in visitor also sees the number of events, and an answer to a guest holds no word of them. «Партнёры» stands in the menu and the footer of the Academy, and a partner page leads to the catalogue by its breadcrumb and by «Все партнёры».

  In `@ds/design-system/blocks`: `OrganisationCard`, `OrganisationCardSkeleton`, `organisationCounts`, and `catalogHref` of `OrganisationHero`.

- [#3931](https://github.com/doctor-school/ds-platform/pull/3931) [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Product copy on both storefronts no longer says «бесплатно» or who pays for the education. The doctor home hero, the footer note, the registration screen and the partner-data consent, the Academy «Что такое Doctor.School» cards and the golden-seed event descriptions drop the phrase. A zero Pul cost shows nothing: the event page has no «Участие» row and the event card has no cost chip; a positive cost still reads «N Pul». The event-page partner plate is headed by the partner-material mark «Партнёрский материал» instead of «При поддержке».

  Breaking for `@ds/design-system`: `EVENT_PAGE_COPY.priceFree` / `EventPageCopy.priceFree`, the `WebinarCard` `freeLabel` prop and the `EventSignupCondition.tone` field are removed.

- [#2572](https://github.com/doctor-school/ds-platform/pull/2572) [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - One code step (003 EARS-42/41): sign-in by code and the post-registration confirmation draw the same step on both storefronts — «Проверьте почту» / «Проверьте телефон», the address exactly as typed (bold, wrapping inside the column), six letter-or-digit cells, «Подтвердить и войти», «← Изменить способ» / «← Изменить почту» beside the resend cooldown, and «Мы отправили новый код на …» after a resend; the sign-in method tabs are hidden on that step. Every code step — this one, the reset «Новый пароль» step and every resend note — names the email or phone exactly as the visitor typed it, never masked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  The auth screens converge on the approved canvas (`design-source/auth.dc.html`) on both storefronts: «Создать аккаунт» / «Забыли пароль?» share one row under the sign-in card and its code step (`AuthCard` footer), the form column stands on the 16px mobile gutter (`AuthLayout`, the new `gutter-sm` spacing role), the return-context plate above a form bleeds by that same token so a 390 screen never scrolls sideways, and «Начать заново» on the reset code step sits on the content edge.

  The Academy sign-in and registration screens show the white «Doctor School» lockup on the dark page (the host states `darkSrc`, as the doctor host does); `dark:` now means the theme class in every app (`@custom-variant dark` in `@ds/design-system/globals.css`, the doctor app's local copy removed), so the swap follows the theme the page shows — the stored choice or the system scheme.

  Breaking (`@ds/design-system`): the 8-digit login code is gone — `LOGIN_OTP_LENGTH`, `EMAIL_CONFIRM_OTP_LENGTH` and every `otpLength` prop of `LoginCard` / `EmailConfirmCard` are removed (`CODE_STEP_LENGTH` = 6); `OtpFocusScreen` takes `backLabel` / `onBack` and no longer renders a title, a sent-to line, a length, a variant or a charset; `OtpField` drops the `plain` variant and its `variant` / `placeholder` props; `LoginCardCopy.otp.verifyTitle` / `codeLabel` are per channel and `resentTo` is new; `EmailConfirmCard` loses the co-equal sign-in / reset links (`links`, `renderLink`, the existing-account copy) and requires `onBack` and `resend`; `takePendingRegistration` is replaced by `peekPendingRegistration` over a `{ identifier, registration, form }` hold; `maskDestination` is removed and `LoginCard` / `PasswordRecoveryCard` render the destination unmasked ([#2607](https://github.com/doctor-school/ds-platform/issues/2607)).

  Breaking (`@ds/auth-flow`): the host config names its verify command in `api.verifyPath`; the code step submits the held registration values with the code to it and the accepted answer is the session — the post-verify password replay and the cold-step routing to `/login` are gone. A 021 access-condition refusal on the doctor verify reads as the registration door reads that condition.

- [#5064](https://github.com/doctor-school/ds-platform/pull/5064) [`9525710`](https://github.com/doctor-school/ds-platform/commit/95257108d5d6824dd51880f44e310f2144620db8) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 032 EARS-16, EARS-21, 030 EARS-15 ([#5059](https://github.com/doctor-school/ds-platform/issues/5059)): a partner logo that does not load no longer leaves the browser's broken-picture sign. The partner card and the partner page show the two letters of the name, as for a partner without a logo; the project page shows the investor's name. The same holds for a logo that failed before the page became interactive.
- Updated dependencies [[`b7b2f39`](https://github.com/doctor-school/ds-platform/commit/b7b2f3979a63ec6f923b09811473916cba2728b9), [`3e5d784`](https://github.com/doctor-school/ds-platform/commit/3e5d7841bb990d843bea6bc868f6ac01d67557e5), [`7c69aa0`](https://github.com/doctor-school/ds-platform/commit/7c69aa082318b3513ec5b711ff16bda37b747137), [`b023c1e`](https://github.com/doctor-school/ds-platform/commit/b023c1eac43a77fd9c59bbc457571bdf204718ad), [`edcf6f2`](https://github.com/doctor-school/ds-platform/commit/edcf6f2b661479fdf6678d423a0dd72af8f54d10), [`2c6b386`](https://github.com/doctor-school/ds-platform/commit/2c6b386ec31fe60f214ee05502cd6089acd292c9), [`24e940f`](https://github.com/doctor-school/ds-platform/commit/24e940f36a1ee46b00902dd3dfc011dc5395f701), [`e782e24`](https://github.com/doctor-school/ds-platform/commit/e782e24b5ed9144c2c8139b35fccd42c04703339), [`cfb91e6`](https://github.com/doctor-school/ds-platform/commit/cfb91e68017cca109c9c119beae25af930ad9d91), [`a2c54eb`](https://github.com/doctor-school/ds-platform/commit/a2c54eba0a7581171811371aa90f5d9967962db4), [`492f37a`](https://github.com/doctor-school/ds-platform/commit/492f37ae4de5086a7b6366c9b6d40a6283b10d1a), [`bb3eab5`](https://github.com/doctor-school/ds-platform/commit/bb3eab599c5154a8730787fceb87ff3e6dd97d1e), [`9f76b15`](https://github.com/doctor-school/ds-platform/commit/9f76b15097b18af1b86cb8e04ae3c96064049ba8), [`de75e02`](https://github.com/doctor-school/ds-platform/commit/de75e025388e442097f044877be389626b969aba), [`4349d38`](https://github.com/doctor-school/ds-platform/commit/4349d38b8190ef7f5807fc2c90779570549a1886), [`40352e8`](https://github.com/doctor-school/ds-platform/commit/40352e8b68517e820c010f3e986af0039470cb06), [`e671d42`](https://github.com/doctor-school/ds-platform/commit/e671d42a3993cf4903b5e430a274a9b3c63c0661), [`014853a`](https://github.com/doctor-school/ds-platform/commit/014853a9bbcd231d855fbd9a9c53ac99ba0be27f), [`112cd7f`](https://github.com/doctor-school/ds-platform/commit/112cd7fb12b2b6f2e797eeacd7b3b605e24975b0), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`75b703f`](https://github.com/doctor-school/ds-platform/commit/75b703f30c6af71efdee50b6a5f85c9fb3ad0a98), [`a7f0966`](https://github.com/doctor-school/ds-platform/commit/a7f0966240c116ef078743fc831a8574d5395359), [`e636202`](https://github.com/doctor-school/ds-platform/commit/e6362020b49e979916276d889cd42229f5b7add4), [`76adeca`](https://github.com/doctor-school/ds-platform/commit/76adeca3ac5a1ab227f78a284e78c74e66f64f2e), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`b2294c3`](https://github.com/doctor-school/ds-platform/commit/b2294c324f42717d886ca43d3d721221676ca82f), [`752ae8f`](https://github.com/doctor-school/ds-platform/commit/752ae8f6292c7b92962be27872389b63a3e96f14), [`0d6c948`](https://github.com/doctor-school/ds-platform/commit/0d6c9483e85cac3b3f9870a5e02344bbd9c0d67b), [`bc3cb0b`](https://github.com/doctor-school/ds-platform/commit/bc3cb0b8135a5e03dc50e4831dea24b31ef73c52), [`c7fc123`](https://github.com/doctor-school/ds-platform/commit/c7fc1234591c20ea4a3bb9b9445957bfc1f3a1bd), [`dbb6f0e`](https://github.com/doctor-school/ds-platform/commit/dbb6f0e82897f0c4bf1a7ab82a6da797bb10ec9f), [`62ef2e0`](https://github.com/doctor-school/ds-platform/commit/62ef2e0efaed1ca7b853a3fc99728a39cf570404), [`16577f6`](https://github.com/doctor-school/ds-platform/commit/16577f69d81c262b1375871ac13861d0bf350b57), [`e4a9c7e`](https://github.com/doctor-school/ds-platform/commit/e4a9c7e2d048fa1d727285fb35edf0216545aafa), [`0731e61`](https://github.com/doctor-school/ds-platform/commit/0731e61b027ae12c89aa9f0201a440b9fd41cb6f), [`442a170`](https://github.com/doctor-school/ds-platform/commit/442a1709749a067cca83b52f4d00a2f37a812c5d), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`5c15532`](https://github.com/doctor-school/ds-platform/commit/5c15532f4a520f3925465722d4852f9e30b28761), [`bf17ced`](https://github.com/doctor-school/ds-platform/commit/bf17ced5074adb45fed63294df272897309341af), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`667fac3`](https://github.com/doctor-school/ds-platform/commit/667fac32b2f6746beb230cd65278f5d942444268), [`d1c4cc0`](https://github.com/doctor-school/ds-platform/commit/d1c4cc0d9abb989e331ef59a37f45a8e452dc76c), [`3e096ee`](https://github.com/doctor-school/ds-platform/commit/3e096ee48dff155248caa9cf2122f4db7d70bc8a), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9b13494`](https://github.com/doctor-school/ds-platform/commit/9b134946f6fd3d7729e04bb6548790688a5eb5bd), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`9c4ca20`](https://github.com/doctor-school/ds-platform/commit/9c4ca204ec804216e12ed147fd6490109b07e643), [`cd2cfaf`](https://github.com/doctor-school/ds-platform/commit/cd2cfafb9c36ea1c4110d5e8d7ba6c6676edaab1), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`3f86b8d`](https://github.com/doctor-school/ds-platform/commit/3f86b8dba14ff1503db758e948399ebb03553d3c), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`2afbe91`](https://github.com/doctor-school/ds-platform/commit/2afbe9163a349ed897b2ff7071de6801f8528ad3), [`4cbb0a6`](https://github.com/doctor-school/ds-platform/commit/4cbb0a6fe354186f588a3a24830fa1da41e592b1), [`c1c6050`](https://github.com/doctor-school/ds-platform/commit/c1c6050e92c326b657d28f3543ea3b916f09105d), [`a4ef875`](https://github.com/doctor-school/ds-platform/commit/a4ef875edfa5c30a77b4a4a65b47dbb1242212d4), [`09a5a9b`](https://github.com/doctor-school/ds-platform/commit/09a5a9b4e82677e928345451a76115da096e61ae), [`1007607`](https://github.com/doctor-school/ds-platform/commit/100760758ea20b96c818a680730ad278372839bb), [`af1d32a`](https://github.com/doctor-school/ds-platform/commit/af1d32a7653fb42c07a7952e092f83ccc293a401), [`48cfb4f`](https://github.com/doctor-school/ds-platform/commit/48cfb4f9a16ceafb757770b56a164883fa9b14b7), [`c092e97`](https://github.com/doctor-school/ds-platform/commit/c092e976573859a4f038cecba5e536d9c280805f), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`bbe17b8`](https://github.com/doctor-school/ds-platform/commit/bbe17b8eb2b3ca2141a5999c2e79e8ea5f57c83e), [`18a00a2`](https://github.com/doctor-school/ds-platform/commit/18a00a2a7c2df9b6e08cc4b77763395586953305), [`337781d`](https://github.com/doctor-school/ds-platform/commit/337781deec3fa39a22bf0c7e56fbc273b65e3378), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`3a7734c`](https://github.com/doctor-school/ds-platform/commit/3a7734c1870694f65c5e984904c41f6ccb3df611), [`b8c6527`](https://github.com/doctor-school/ds-platform/commit/b8c6527a85019e0ce83e2bceccf81d035dad23c8), [`94e86cd`](https://github.com/doctor-school/ds-platform/commit/94e86cd43a44d16a9941d5eb8ce084d2462873ca), [`cc7b085`](https://github.com/doctor-school/ds-platform/commit/cc7b085c00146833a6f7a638bdbe525fd961f56d), [`7c196df`](https://github.com/doctor-school/ds-platform/commit/7c196df34bf9d8b4299f1d6c8778f7e02eaae065), [`ffcbc8b`](https://github.com/doctor-school/ds-platform/commit/ffcbc8b953769a71c4cce16d6540730125f1cc31), [`fff3810`](https://github.com/doctor-school/ds-platform/commit/fff3810709b487013c63846fc454674fe4803d3d), [`b196077`](https://github.com/doctor-school/ds-platform/commit/b1960779456bd91bc0906788c356f822140fa855), [`b697504`](https://github.com/doctor-school/ds-platform/commit/b697504df84a2278ea4151847ea444f84fcff516), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`9388284`](https://github.com/doctor-school/ds-platform/commit/9388284e74a18eeb87478fc8ccc405a7caf631c9), [`c9d821d`](https://github.com/doctor-school/ds-platform/commit/c9d821d314725927d7f20aacc04081f07f8629e7), [`5922a37`](https://github.com/doctor-school/ds-platform/commit/5922a373daa5fd617f2b3076cf7ea9be97f4c32b), [`b54d3db`](https://github.com/doctor-school/ds-platform/commit/b54d3dbda91585981f3c29b162049031cd7d3336), [`ce4873c`](https://github.com/doctor-school/ds-platform/commit/ce4873c54d81d9677719abc2fc2a9fb74188be52), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`ba5c902`](https://github.com/doctor-school/ds-platform/commit/ba5c902323c279cba67e535cc431bc7c89ead8e1), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`423dd7d`](https://github.com/doctor-school/ds-platform/commit/423dd7d9151d4d078c6d4c6df040ef5c75acb90e), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`9bce5b4`](https://github.com/doctor-school/ds-platform/commit/9bce5b49b6ae7849ed003fcb4c145fba052eec77), [`d343086`](https://github.com/doctor-school/ds-platform/commit/d34308684b0abd775bd38a6d79f8535a19d3ca53), [`8350915`](https://github.com/doctor-school/ds-platform/commit/835091584a7a9f2e44a3e5dbbc70bd27e7b17495), [`3cbb163`](https://github.com/doctor-school/ds-platform/commit/3cbb16363e5cda884853b49278a30d373507c408), [`4f6fb18`](https://github.com/doctor-school/ds-platform/commit/4f6fb1869cbf13a68d7433c7aaf798fac21af4ab), [`6524fa1`](https://github.com/doctor-school/ds-platform/commit/6524fa149d6feb1586f316004bf435d00469491e), [`6afe6e3`](https://github.com/doctor-school/ds-platform/commit/6afe6e336b15e8a0eaa9c502e72a17c9a1f09a99), [`44902f9`](https://github.com/doctor-school/ds-platform/commit/44902f9e0b23af2eb8e3227ed78392f3afaa891d), [`cea32b7`](https://github.com/doctor-school/ds-platform/commit/cea32b79bc496b99220c03bca8d072dfbde76a1b), [`22c8d1e`](https://github.com/doctor-school/ds-platform/commit/22c8d1ef07a7ebf501389b75ae8b1309eb3e0de9), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`de024c9`](https://github.com/doctor-school/ds-platform/commit/de024c9daecee663cc52a498712e7641e18759fb), [`8c72f43`](https://github.com/doctor-school/ds-platform/commit/8c72f43cd72f8fad78a7952e6e71309ab055b2b0), [`d2f3d91`](https://github.com/doctor-school/ds-platform/commit/d2f3d91dcae0e6be16cb50c9c598dfd000f4a678), [`3f5fb3e`](https://github.com/doctor-school/ds-platform/commit/3f5fb3efc32cb9b49e61662a57e79157e52fc2eb), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`1e18f3f`](https://github.com/doctor-school/ds-platform/commit/1e18f3fcad2965d8494fba1339d170eddc8d06d2), [`4016b60`](https://github.com/doctor-school/ds-platform/commit/4016b60050758927b682d76baae9cddbfd2d9330), [`a8eed16`](https://github.com/doctor-school/ds-platform/commit/a8eed16a5c10884386df93c1af1fd650296ef2d9), [`0b41632`](https://github.com/doctor-school/ds-platform/commit/0b41632eda3cdbbf574fe202624bbdf6b1e754e3), [`0d8d973`](https://github.com/doctor-school/ds-platform/commit/0d8d973b1e42c3ec60635d8856c1f65dc2085265), [`d2df276`](https://github.com/doctor-school/ds-platform/commit/d2df276fae7fa13cedbd6c3ba22a628908b7b1d0), [`f7405fb`](https://github.com/doctor-school/ds-platform/commit/f7405fb4e9b9a68f3fa353d469056d188229b415), [`afb9041`](https://github.com/doctor-school/ds-platform/commit/afb90416e89733c738cca23832c98a741077d1ec), [`0d4da1f`](https://github.com/doctor-school/ds-platform/commit/0d4da1f1f7cbdf106e09e1907dc2d07d5478591f), [`8c46e5a`](https://github.com/doctor-school/ds-platform/commit/8c46e5a7a9c912d43e9dbe69c46810cbbc2f5a1b), [`da58550`](https://github.com/doctor-school/ds-platform/commit/da585506e07514d57ce6fd8083a1c28c8b543cb5), [`65af6b1`](https://github.com/doctor-school/ds-platform/commit/65af6b1b8c7490cb0982233a3c41fa4bf0009da1), [`5c52004`](https://github.com/doctor-school/ds-platform/commit/5c52004c3403f167dd0d89a4544defd3a6a172c3), [`477fb14`](https://github.com/doctor-school/ds-platform/commit/477fb1436b9796becaf35b3f390576afc2e15bc0), [`d752f97`](https://github.com/doctor-school/ds-platform/commit/d752f970b3931bb6a5d2699800a1466254471145), [`59ba497`](https://github.com/doctor-school/ds-platform/commit/59ba49768494c1dd54cd8f3a86ca38e745dfb1e5), [`4fcb5c7`](https://github.com/doctor-school/ds-platform/commit/4fcb5c756b1b7fcb6cade20c32f1d4c96193ea2a), [`6d58229`](https://github.com/doctor-school/ds-platform/commit/6d58229bb05897b4e121b7e2f56a22dcf2f73de4), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`ca8b0ec`](https://github.com/doctor-school/ds-platform/commit/ca8b0ec7ef2229680f7ac3893cc5329528b6539c), [`a96324a`](https://github.com/doctor-school/ds-platform/commit/a96324ad91d0598643e8dccedf71e41c7c6feed2), [`94e9c36`](https://github.com/doctor-school/ds-platform/commit/94e9c36ccdaa90005a9a9958279b6b521e5bbf8a), [`0614f2c`](https://github.com/doctor-school/ds-platform/commit/0614f2c6ac5c52fe7b7b107505c0fdcf2cd29d1b), [`6040122`](https://github.com/doctor-school/ds-platform/commit/6040122fdbe6d98643612e1a3ad851b0861257a0), [`68eda66`](https://github.com/doctor-school/ds-platform/commit/68eda66a9527bc38218da64bcb10097451d856f6), [`e712be2`](https://github.com/doctor-school/ds-platform/commit/e712be27b7564e1a925532377002638c1164489b), [`0212f80`](https://github.com/doctor-school/ds-platform/commit/0212f80678da2fb087688192404cf0c5447f1521), [`d8ab3cf`](https://github.com/doctor-school/ds-platform/commit/d8ab3cfd6532eec4e41db63a5953a4d114c50d82), [`c8c05f2`](https://github.com/doctor-school/ds-platform/commit/c8c05f2845da1edaf3376eeda5a8c0fa103ad8b7), [`33bb5c4`](https://github.com/doctor-school/ds-platform/commit/33bb5c4db4266b22af15ab557e62c5a78f10e85d), [`ee5f0d5`](https://github.com/doctor-school/ds-platform/commit/ee5f0d5cc4b86a1e6dc45722ff88cc03cf690dd5), [`fb38777`](https://github.com/doctor-school/ds-platform/commit/fb387779501473a8c19f1aaf19272b4b4bc3962e), [`7ac7bd1`](https://github.com/doctor-school/ds-platform/commit/7ac7bd1567b47af7d321d87b94a68eb171e2598b), [`0d505a0`](https://github.com/doctor-school/ds-platform/commit/0d505a0452c2579719f4d106978ec4504e6f553f), [`7ce803d`](https://github.com/doctor-school/ds-platform/commit/7ce803d52e9f4dd7df9f71d19d0e912030205174), [`95f8ef7`](https://github.com/doctor-school/ds-platform/commit/95f8ef7a0c9d1a2be9e0d2f530b6c2ad3452e27e), [`d67683f`](https://github.com/doctor-school/ds-platform/commit/d67683f69b9df535d13e9735e2931c1647d18e7f), [`b8e3b43`](https://github.com/doctor-school/ds-platform/commit/b8e3b4300efab5408ebccc70f9b6affdfe6e2eca), [`7068f13`](https://github.com/doctor-school/ds-platform/commit/7068f138748ccdda57597777f439c73794803999), [`f2a95be`](https://github.com/doctor-school/ds-platform/commit/f2a95befe89346d10265b9cea0ceb4c4cfe2396d), [`b35d573`](https://github.com/doctor-school/ds-platform/commit/b35d573a0e9e15c315cf9f8e0c641c5917f9a29f), [`459a4d7`](https://github.com/doctor-school/ds-platform/commit/459a4d750fa1ead35e69f247dbd0c2d342cd76c4), [`c0c5ca6`](https://github.com/doctor-school/ds-platform/commit/c0c5ca67601210283e4ca28d6619e881196ddcd5), [`1d044ef`](https://github.com/doctor-school/ds-platform/commit/1d044eff367955f42e720b8daede06456f7edafe), [`b4ef887`](https://github.com/doctor-school/ds-platform/commit/b4ef8870accda653433603550d8d4c1a3ccc91d8), [`83a6ac3`](https://github.com/doctor-school/ds-platform/commit/83a6ac363ff91b430a20dcff73b7032f74c22e80), [`93def2c`](https://github.com/doctor-school/ds-platform/commit/93def2ccacfc1543efac5bfa68d4f173110f2754), [`46d306f`](https://github.com/doctor-school/ds-platform/commit/46d306fe67fe63de6527ce6aed9eae7f6545c491), [`826cc75`](https://github.com/doctor-school/ds-platform/commit/826cc75e7b75a785dcd8f88652baf77ccd209bcb), [`84f9123`](https://github.com/doctor-school/ds-platform/commit/84f9123b525232a3e028e0acaf2979adeb078c79), [`4e438b3`](https://github.com/doctor-school/ds-platform/commit/4e438b35bd1ab456f7e0a33dc16a139521ee2ce0), [`55054a8`](https://github.com/doctor-school/ds-platform/commit/55054a8ee23840025ee7bc75cd0bf5da0139df63), [`027b52d`](https://github.com/doctor-school/ds-platform/commit/027b52d85873c669fdaec1c04ccc3b374ad4ddd6), [`9843583`](https://github.com/doctor-school/ds-platform/commit/98435837f4af21a6a4bd8432e85fef8e2284fc00), [`b786f15`](https://github.com/doctor-school/ds-platform/commit/b786f1510cb9b47fb8c03593d0ce49b60da953b4), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`3353e47`](https://github.com/doctor-school/ds-platform/commit/3353e4733341713b23e580fbfd645ac3cf4684dc), [`a130564`](https://github.com/doctor-school/ds-platform/commit/a1305649303530f120c97ab77f0589bce0b8ecad), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`726a458`](https://github.com/doctor-school/ds-platform/commit/726a45811cfcfccc8cd147cee97d409dce023055), [`0387fbe`](https://github.com/doctor-school/ds-platform/commit/0387fbeb2e073e0eed2399531e046462ce0f6629), [`e029ee1`](https://github.com/doctor-school/ds-platform/commit/e029ee1295f9d27be72f4c4982d037b80e9f7e16), [`218bd42`](https://github.com/doctor-school/ds-platform/commit/218bd4271f37f675da6ff165dd96b81bbf6d9a40), [`a626964`](https://github.com/doctor-school/ds-platform/commit/a6269644e75601b6ec519d93fff60a3eb787216c), [`582571d`](https://github.com/doctor-school/ds-platform/commit/582571de2440d10bb4ec4a2d7bb65326e46daea9), [`cc92f0e`](https://github.com/doctor-school/ds-platform/commit/cc92f0ea2b9f0f10672a00a232413a33a2f027cf), [`423ea8e`](https://github.com/doctor-school/ds-platform/commit/423ea8ed3459fa6c8f1e2f47ba5b7f6850a2f4e2), [`18010a5`](https://github.com/doctor-school/ds-platform/commit/18010a5c55d7463f7bc71918f6bc4438d1cc7967), [`1414aa6`](https://github.com/doctor-school/ds-platform/commit/1414aa60bc31765a8ef3900653b65e8a3b2e4efb), [`a131d18`](https://github.com/doctor-school/ds-platform/commit/a131d18bd386f04e261cf7ae65f748578ce1ffe1), [`1ecd8d7`](https://github.com/doctor-school/ds-platform/commit/1ecd8d742da488cb36a8ee9ae6375ec2b961bc81), [`807ef52`](https://github.com/doctor-school/ds-platform/commit/807ef5262ccca61160eb97770819f3491f5a098e), [`a87b36f`](https://github.com/doctor-school/ds-platform/commit/a87b36f47dede4e9c7ebb2509d4a8a11a2e0c695), [`b5a8ead`](https://github.com/doctor-school/ds-platform/commit/b5a8eadc11e92de4c6ee048527173f8d8fb51d73), [`5989849`](https://github.com/doctor-school/ds-platform/commit/59898495b4092111a9f2b19f66b506fde7e154ce), [`fa9238d`](https://github.com/doctor-school/ds-platform/commit/fa9238df95f2a1917f49a3f88645c44a765374e2), [`6ee14be`](https://github.com/doctor-school/ds-platform/commit/6ee14be5fbb3dc90fed3535326d04b87b51b8487), [`91ddb8a`](https://github.com/doctor-school/ds-platform/commit/91ddb8a3af9123e7e2c4ed30465f62920f2a6013), [`35c640c`](https://github.com/doctor-school/ds-platform/commit/35c640c64547c9963608fa361514a5e15c1c1f35), [`eaf07a6`](https://github.com/doctor-school/ds-platform/commit/eaf07a6fbb742a2bcf3a446da59a1ccab8d96942), [`ba703cf`](https://github.com/doctor-school/ds-platform/commit/ba703cfbd495ad3b732f43a68ca87fc796ad64f4), [`2d53b9c`](https://github.com/doctor-school/ds-platform/commit/2d53b9ce24edcfdd5232b687f9a378bab8678fde), [`9525710`](https://github.com/doctor-school/ds-platform/commit/95257108d5d6824dd51880f44e310f2144620db8), [`8ae9c15`](https://github.com/doctor-school/ds-platform/commit/8ae9c15f908d94e49a857121c70a4e9390f1ca14), [`247b352`](https://github.com/doctor-school/ds-platform/commit/247b3524c9addd7e7ebf83a19ac8615a79b3e306), [`c754a6d`](https://github.com/doctor-school/ds-platform/commit/c754a6d5a11e8d72ef26d7cc756cc26cafda3977), [`ed94b36`](https://github.com/doctor-school/ds-platform/commit/ed94b36260d4ef98d16a9d8f0f1e1bdbd33c8449), [`dbc5624`](https://github.com/doctor-school/ds-platform/commit/dbc5624ef3cacf00d7fb60119f5045248fe22299), [`87e7143`](https://github.com/doctor-school/ds-platform/commit/87e7143dd89b7d6d9942f7008f92c64899dd8431), [`1853c46`](https://github.com/doctor-school/ds-platform/commit/1853c46b619aa78d69e4da96c6d5e1a7a02d517d), [`b7e535c`](https://github.com/doctor-school/ds-platform/commit/b7e535c34ce4bbd750c5167f750c3e88dd7b381d), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`096f73f`](https://github.com/doctor-school/ds-platform/commit/096f73ff412db2ac636cd04cb624209e7613da93), [`b1e5396`](https://github.com/doctor-school/ds-platform/commit/b1e5396f7a3516895a1e1dcd10a7fd62090d9f61), [`a4c37d2`](https://github.com/doctor-school/ds-platform/commit/a4c37d24812727cbfad64cd969446b0ee234848a), [`e26551d`](https://github.com/doctor-school/ds-platform/commit/e26551d777b683079f7dbed7f68e9ab8475a4508), [`7bb7040`](https://github.com/doctor-school/ds-platform/commit/7bb7040046f9ee2f2f4f0b3c007918bc9d2cba84), [`3ae7607`](https://github.com/doctor-school/ds-platform/commit/3ae7607a52c1143dcd1fae78b854ce627cf94b6b), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`c44edb2`](https://github.com/doctor-school/ds-platform/commit/c44edb23b6ad5ed5955651b8ccad09ce0b86d751), [`1d53550`](https://github.com/doctor-school/ds-platform/commit/1d535508dc5f0bcb0b82964b12ecc1f74d58b52a), [`509bfe2`](https://github.com/doctor-school/ds-platform/commit/509bfe21fa31222013dc78b7d70b78d5e04e51d0), [`026327e`](https://github.com/doctor-school/ds-platform/commit/026327eb09f34c722b68a6a50e0e2b4a3018003c), [`e33baab`](https://github.com/doctor-school/ds-platform/commit/e33baab31e3f594a62470977270848e733a20fcc), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`b0d5750`](https://github.com/doctor-school/ds-platform/commit/b0d57504a82e638ebc4475fee62943e90bd85d40), [`0f0ad57`](https://github.com/doctor-school/ds-platform/commit/0f0ad57d1e3223ab7124ff38b1363be43eb579d2), [`2680028`](https://github.com/doctor-school/ds-platform/commit/26800282aa5c1ec2e30bc099b836f8aab06b9c18), [`bb4b540`](https://github.com/doctor-school/ds-platform/commit/bb4b540302e36d4edace761fe5e68e96932cdecd), [`103c74d`](https://github.com/doctor-school/ds-platform/commit/103c74deb7f6e51c0467c520ebfd1813272000bb), [`bc6cc00`](https://github.com/doctor-school/ds-platform/commit/bc6cc0013ce4aeee6fe3b4e990030a7718a0703f), [`5912916`](https://github.com/doctor-school/ds-platform/commit/5912916deaab5efea847a94fada3f0ea232634b1), [`972ccca`](https://github.com/doctor-school/ds-platform/commit/972ccca5d12e9bbe83f2be7c0c4ca90aa9401e9e), [`82697f8`](https://github.com/doctor-school/ds-platform/commit/82697f8e81fdc31989757c83b93a96547eed06a9), [`4053361`](https://github.com/doctor-school/ds-platform/commit/40533617334ba73a7d9e53b3bf6c6af38c56d744)]:
  - @ds/schemas@7.0.0
  - @ds/design-system@6.0.0
  - @ds/legal-content@0.2.0

## 0.2.0

### Minor Changes

- [#1964](https://github.com/doctor-school/ds-platform/pull/1964) [`c120660`](https://github.com/doctor-school/ds-platform/commit/c1206608e95b365e77ff47563926452287243f32) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Doctor storefront `/account`: the shell's signed-in «Личный кабинет» action now
  resolves to a real route instead of a 404. The account-profile composition (003
  EARS-27/28) is lifted out of the Academy page into the shared
  `@ds/design-system/blocks` `<AccountProfileCard>`, and both storefronts mount that
  one block — the Academy keeps its `next-intl` copy and routes, the doctor host
  passes RU literals, its own `/v1` transport and a storefront landing on sign-out.
  A `null` href hides its row, so no host renders a link it cannot serve. The
  showcase catalogues the new block; the Academy surface itself is unchanged.

### Patch Changes

- [#1990](https://github.com/doctor-school/ds-platform/pull/1990) [`b6f0fcd`](https://github.com/doctor-school/ds-platform/commit/b6f0fcde0872ac1c9517498cfb101cac3c42fd09) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 021 EARS-10 — a confirmed doctor lands on the return target they came from, with the personal cabinet as the secondary action.

  New shared block `RegistrationSuccessCard` (`@ds/design-system/blocks`, composed only from `AuthCard` / `Button` / `Alert`): the post-confirmation success screen with a promise/fact points line, an optional profile-motivation line, an optional degraded-landing reason row (`role="status"`) and a ranked primary/secondary action pair.

  `apps/doctor` submits the emailed code to the single storefront command `POST /v1/storefront/doctor/confirm` (which verifies the code and decides the landing in one round trip) instead of the generic `/v1/auth/verify`, and replaces the confirm card with that block. The primary action is the server's `primaryAction.href` when the carried return target is still live or was degraded to the nearest honest destination (`ended` / `full` / `unpublished` / `missing`, each stated in RU above the actions); with nothing carried it is the LD-4 landing the register page computed from the specialty read. `/account` is always secondary, never the default. While the API returns `credited: null` the points line reads as the pending promise it is — no amount, no ledger link — and the profile-motivation line is absent until `profileCompletion` carries a string.

- Updated dependencies [[`4e48d2a`](https://github.com/doctor-school/ds-platform/commit/4e48d2a98cb2c288db9c589bc6fc96da43f00401), [`bd198c3`](https://github.com/doctor-school/ds-platform/commit/bd198c33d326750623b73ecea4e9cd6239abab32), [`7aba7ae`](https://github.com/doctor-school/ds-platform/commit/7aba7aef5843d34245b07b7fd52b021ff297eaa8), [`68f69b3`](https://github.com/doctor-school/ds-platform/commit/68f69b3bae1407c506891d046919583becc0ac63), [`98d9509`](https://github.com/doctor-school/ds-platform/commit/98d9509a65216edfd8d6c99a9074b82d011e4cd9), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`c120660`](https://github.com/doctor-school/ds-platform/commit/c1206608e95b365e77ff47563926452287243f32), [`f93d81c`](https://github.com/doctor-school/ds-platform/commit/f93d81c444ebf021f0562c18e8b76b3dc4354bd2), [`e926d75`](https://github.com/doctor-school/ds-platform/commit/e926d75c9c71037687fc25de37e41539a3ba3d6d), [`06209df`](https://github.com/doctor-school/ds-platform/commit/06209df8a40e21749ebfac76cc118e65934e2c84), [`6484a11`](https://github.com/doctor-school/ds-platform/commit/6484a11ff00db3e4ced30227c64ed5b251bf5c4d), [`654f3ba`](https://github.com/doctor-school/ds-platform/commit/654f3baaf2dd8772de1820e2199baa982d539102), [`a846acd`](https://github.com/doctor-school/ds-platform/commit/a846acd36863bcd6b6ad0c6aad5ba477e6f6c839), [`8c54c06`](https://github.com/doctor-school/ds-platform/commit/8c54c06f7f4ce452eb2665d4680d1ce80fe87ad1), [`ec001b1`](https://github.com/doctor-school/ds-platform/commit/ec001b1c6cce81169ef056c3c09dffec5df3460b), [`04fa58f`](https://github.com/doctor-school/ds-platform/commit/04fa58f9dcbbc0131e30bdb3cd0bb52413c05d9d), [`d565d04`](https://github.com/doctor-school/ds-platform/commit/d565d049c4597b7ab2e30d34ec673f110abcfaf7), [`a846acd`](https://github.com/doctor-school/ds-platform/commit/a846acd36863bcd6b6ad0c6aad5ba477e6f6c839), [`bc18826`](https://github.com/doctor-school/ds-platform/commit/bc188260cc26a6781c4fe1ff9f3bb4f7ae73a727), [`d32a070`](https://github.com/doctor-school/ds-platform/commit/d32a07089ea8b9c36f8cb085cc610d238042a70e), [`e6f4eba`](https://github.com/doctor-school/ds-platform/commit/e6f4eba29b04faac067a62ad4ce9b7fcdb09cb32), [`9ea994f`](https://github.com/doctor-school/ds-platform/commit/9ea994fb52a731be7a183181f8753367386de3bf), [`57ef112`](https://github.com/doctor-school/ds-platform/commit/57ef11212e6cab3c3dde3029775688ff9cc74ed4), [`d04e10a`](https://github.com/doctor-school/ds-platform/commit/d04e10a0c24dce99c573cc33862e8ef8bc64e823), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`bf0c6d8`](https://github.com/doctor-school/ds-platform/commit/bf0c6d8b2afebfe00ebe879da0aada0a1c631c3f), [`8f5ea39`](https://github.com/doctor-school/ds-platform/commit/8f5ea39ead9446fef812425d5f4e3ae9bd723495), [`71f382c`](https://github.com/doctor-school/ds-platform/commit/71f382ce9b17e97ad947da94773143c378f9179e), [`29aca1e`](https://github.com/doctor-school/ds-platform/commit/29aca1efe2e468cd5ab02ea87176e5e64ea2c3c6), [`6ac683b`](https://github.com/doctor-school/ds-platform/commit/6ac683b8bf94663a55cb6dbab542aa851220bba5), [`0e0f1cf`](https://github.com/doctor-school/ds-platform/commit/0e0f1cf895748b9185ab44e5055044ba36a37a57), [`b6f0fcd`](https://github.com/doctor-school/ds-platform/commit/b6f0fcde0872ac1c9517498cfb101cac3c42fd09), [`5688b56`](https://github.com/doctor-school/ds-platform/commit/5688b564e2b4850a8a0fd81813dde210e99fd827), [`439e749`](https://github.com/doctor-school/ds-platform/commit/439e74902873f9c3bb0900e73ad393f7c192be1e), [`5a8e03f`](https://github.com/doctor-school/ds-platform/commit/5a8e03f0746ffcc3b8fb7260d906785f4b7b9a0e), [`cdd7b52`](https://github.com/doctor-school/ds-platform/commit/cdd7b52c9c64d27c976c08f4060b64f0c54830bd), [`dad13c3`](https://github.com/doctor-school/ds-platform/commit/dad13c3628625ef2ac5b67bcb4cc144b299ebb71), [`dfe3a50`](https://github.com/doctor-school/ds-platform/commit/dfe3a5098073a4d57d4656d21dd8e5b801748970), [`836cad8`](https://github.com/doctor-school/ds-platform/commit/836cad87fd5691ddfbcea3614cf1c3df4ca6b321), [`c734f7b`](https://github.com/doctor-school/ds-platform/commit/c734f7b8df04c6514550da38894ffd681f702f86), [`222667b`](https://github.com/doctor-school/ds-platform/commit/222667baccba9cfcf0b7671a582f68127db4c99c), [`68ba282`](https://github.com/doctor-school/ds-platform/commit/68ba2821bfede1afd2d10cef8e62974450e2c889)]:
  - @ds/design-system@5.4.0
  - @ds/schemas@6.0.0
  - @ds/legal-content@0.1.0

## 0.1.1

### Patch Changes

- Updated dependencies [[`f8cb3f9`](https://github.com/doctor-school/ds-platform/commit/f8cb3f93c6c2512433a5840afcbdbbb0ef28a712), [`ea28861`](https://github.com/doctor-school/ds-platform/commit/ea2886168662925eb58ad522633e4a9f2bca40da), [`77d8a33`](https://github.com/doctor-school/ds-platform/commit/77d8a3369f6e5fb0cd4d8e6d2df692367d76c793), [`e987b7c`](https://github.com/doctor-school/ds-platform/commit/e987b7cb853b614bef9f901b9dba7adfd3db233b)]:
  - @ds/schemas@5.0.0
  - @ds/design-system@5.3.0

## 0.1.0

### Minor Changes

- [#1651](https://github.com/doctor-school/ds-platform/pull/1651) [`1ec641e`](https://github.com/doctor-school/ds-platform/commit/1ec641e59b849a2e728c4bdbfdf7486a31fd6825) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - Give cursor-paged feeds an honest paging control. `<Pagination>` gains an additive `mode="cursor"` shape — «Назад» / current page / «Вперёд», rendered only where a page actually exists — alongside the unchanged default numbered mode, and `<EventList>` passes it through (`paginationMode="cursor"` with `hasPrevious` / `hasNext`). The portal's webinar archive, a cursor feed with no knowable total, stops fabricating a page count and rendering page numbers that did nothing when clicked; its `?cursorTrail=` is now a bounded window of the cursors «Назад» can use instead of growing with every page forward.

### Patch Changes

- Updated dependencies [[`de51447`](https://github.com/doctor-school/ds-platform/commit/de5144764860d6e3c009330d7ea4d667316be367), [`3833f11`](https://github.com/doctor-school/ds-platform/commit/3833f1177f9fc93d47cdc75469582069a0eb9a4b), [`1ec641e`](https://github.com/doctor-school/ds-platform/commit/1ec641e59b849a2e728c4bdbfdf7486a31fd6825), [`3a13d7c`](https://github.com/doctor-school/ds-platform/commit/3a13d7cca9ec57062a8c102ef811471a7eb86651), [`89e24a2`](https://github.com/doctor-school/ds-platform/commit/89e24a2b49f59887977271210b7ea5b333e339ad), [`e1b771f`](https://github.com/doctor-school/ds-platform/commit/e1b771fdeddc55990c67a5f903aba280d7d174b4), [`2d76e79`](https://github.com/doctor-school/ds-platform/commit/2d76e794ab7ef5d6ea937f2755d9819ef833042e), [`16dfd8b`](https://github.com/doctor-school/ds-platform/commit/16dfd8bb0388caff1a91032ee44d6c3ade0528ad), [`2883a90`](https://github.com/doctor-school/ds-platform/commit/2883a90d978fe1aa51edcb409ef9984fabdc585e), [`f9b61ce`](https://github.com/doctor-school/ds-platform/commit/f9b61ce678f906c31abcba507f3eff8e639e2c54), [`ba859b3`](https://github.com/doctor-school/ds-platform/commit/ba859b3d90fe7a9436dd677f92045ccbd79e8dbb), [`9ee8b78`](https://github.com/doctor-school/ds-platform/commit/9ee8b78b7b3c575a5cf8ae425517040baaaf8cae), [`dc0fcf9`](https://github.com/doctor-school/ds-platform/commit/dc0fcf9f5c7ef1569003552b244be654229c9f06), [`b1533e3`](https://github.com/doctor-school/ds-platform/commit/b1533e318780e09c96689bb7de54283bf09c0e69)]:
  - @ds/design-system@5.2.0
  - @ds/schemas@4.0.0

## 0.0.24

### Patch Changes

- Updated dependencies [[`efb730f`](https://github.com/doctor-school/ds-platform/commit/efb730f3fce255c9cbd9eee0de7cfd4ac4791d13), [`d2237c2`](https://github.com/doctor-school/ds-platform/commit/d2237c2f75e308574a7e6f1b01f8b3c1fa265a5c)]:
  - @ds/schemas@3.4.0
  - @ds/design-system@5.1.3

## 0.0.23

### Patch Changes

- Updated dependencies [[`f1a6062`](https://github.com/doctor-school/ds-platform/commit/f1a606231c5c3c5ead47465023db479fb4d3b416)]:
  - @ds/schemas@3.3.0
  - @ds/design-system@5.1.2

## 0.0.22

### Patch Changes

- Updated dependencies [[`f81468d`](https://github.com/doctor-school/ds-platform/commit/f81468d52165898f8c7b1f0de553917f4d0ed18b), [`2226016`](https://github.com/doctor-school/ds-platform/commit/222601672d17079eb06914a34dd894b6993dc4c3), [`d388a70`](https://github.com/doctor-school/ds-platform/commit/d388a70455b8c04eb9fe69fbb534da2765fe25a5)]:
  - @ds/schemas@3.2.0
  - @ds/design-system@5.1.1

## 0.0.21

### Patch Changes

- Updated dependencies [[`f17dca0`](https://github.com/doctor-school/ds-platform/commit/f17dca0366368a3b59dedb6e8c7aa604081eaca5), [`1789e78`](https://github.com/doctor-school/ds-platform/commit/1789e785c2e129a8876389215cf67e9a8d72bb63)]:
  - @ds/schemas@3.1.0
  - @ds/design-system@5.1.0

## 0.0.20

### Patch Changes

- Updated dependencies [[`74a1731`](https://github.com/doctor-school/ds-platform/commit/74a173134347ad1bafad8b54e3e16d62a4d8ec33), [`717921a`](https://github.com/doctor-school/ds-platform/commit/717921ab7da5745cff5f833bbbc049736b6a96d3)]:
  - @ds/schemas@3.0.0
  - @ds/design-system@5.0.0

## 0.0.19

### Patch Changes

- [#1356](https://github.com/doctor-school/ds-platform/pull/1356) [`fde1591`](https://github.com/doctor-school/ds-platform/commit/fde1591457f63310d24ad5867b08695c7c263da2) Thanks [@sidorovanthon](https://github.com/sidorovanthon)! - 012 EARS-1 — project authoring vertical ([#1283](https://github.com/doctor-school/ds-platform/issues/1283))

  Additive across five packages, no breaking change to an existing export:

  - `@ds/db`: the `projects` entity, the extended retained `idempotency_keys`
    contract and `media_cleanup_jobs`, all with DB-enforced retained lifecycles.
  - `@ds/schemas`: taxonomy DTOs, the exact 012 `errorCode` set, the idempotency /
    ETag protocol helpers and the shared canonical slugifier.
  - `@ds/api`: `GET/POST /v1/admin/projects`, `GET/PATCH /v1/admin/projects/:id`,
    the fenced idempotency service, the shared still-image normalizer and the
    durable media-cleanup worker; the object-storage port gains an opt-in
    write-once PUT.
  - `@ds/design-system`: two new primitives — `Textarea` (with a
    no-truncation character counter) and `MediaDropzone`.
  - `@ds/admin`: the shared taxonomy admin list shell and the tabbed project
    detail/create surfaces.
  - `@ds/showcase`: catalogue entries for the two new primitives.

- Updated dependencies [[`fde1591`](https://github.com/doctor-school/ds-platform/commit/fde1591457f63310d24ad5867b08695c7c263da2)]:
  - @ds/schemas@2.3.0
  - @ds/design-system@4.2.0

## 0.0.18

### Patch Changes

- Updated dependencies [[`e556fbf`](https://github.com/doctor-school/ds-platform/commit/e556fbfd119d19f5940a5f4dc83aec0501359cd7)]:
  - @ds/design-system@4.1.0

## 0.0.17

### Patch Changes

- Updated dependencies [[`823f0d3`](https://github.com/doctor-school/ds-platform/commit/823f0d319994754e6eb24092508ff5c76189cb88), [`d6b365f`](https://github.com/doctor-school/ds-platform/commit/d6b365fbeb28732c2b561f78b420ea060e96970b), [`40f50a8`](https://github.com/doctor-school/ds-platform/commit/40f50a8d316a17b00642d78de8bc64439ab0464d), [`2114512`](https://github.com/doctor-school/ds-platform/commit/2114512b17822587280804a012b875e1512d4343)]:
  - @ds/schemas@2.2.0
  - @ds/design-system@4.0.2

## 0.0.16

### Patch Changes

- Updated dependencies [[`88bc412`](https://github.com/doctor-school/ds-platform/commit/88bc412cb3620e83202979c9026e8505d3a696d1), [`7355ade`](https://github.com/doctor-school/ds-platform/commit/7355adea6c7d76b471deecdee774f339ce049750)]:
  - @ds/schemas@2.1.0
  - @ds/design-system@4.0.1

## 0.0.15

### Patch Changes

- Updated dependencies [[`326df3c`](https://github.com/doctor-school/ds-platform/commit/326df3cce477af6792d9f282e594888784cab69a), [`807887e`](https://github.com/doctor-school/ds-platform/commit/807887e60668264b467e943f61d2e7e30ebbb335)]:
  - @ds/schemas@2.0.0
  - @ds/design-system@4.0.0

## 0.0.14

### Patch Changes

- Updated dependencies [[`f09fecd`](https://github.com/doctor-school/ds-platform/commit/f09fecd905942d611f80717fdf69c465d4efa244)]:
  - @ds/design-system@3.1.0

## 0.0.13

### Patch Changes

- Updated dependencies [[`62892f6`](https://github.com/doctor-school/ds-platform/commit/62892f683c34885bb02b760480f4fb68b0283c7e), [`c717a70`](https://github.com/doctor-school/ds-platform/commit/c717a70e3c587ffbec36239bc030d64dc724f765)]:
  - @ds/design-system@3.0.0

## 0.0.12

### Patch Changes

- Updated dependencies [[`6e69dca`](https://github.com/doctor-school/ds-platform/commit/6e69dca014cddd58fe3d3fb3948dfe1b24143540), [`5b725d7`](https://github.com/doctor-school/ds-platform/commit/5b725d733f653a6d45cc8c2bffaba85764aaad26), [`4e09ff2`](https://github.com/doctor-school/ds-platform/commit/4e09ff212b6fb808f4e0c7b70cf72f1b84cc3f8c), [`6b6b36f`](https://github.com/doctor-school/ds-platform/commit/6b6b36f4267a96bb696a98acdf53024a7037d3cd), [`2ff3a77`](https://github.com/doctor-school/ds-platform/commit/2ff3a77344b9f691603f8f433a57d4a7a3adbaf3), [`77931ba`](https://github.com/doctor-school/ds-platform/commit/77931bae0b435ae6af9238a9d195c95b8ab5638e)]:
  - @ds/design-system@2.0.0

## 0.0.11

### Patch Changes

- Updated dependencies [[`036ad36`](https://github.com/doctor-school/ds-platform/commit/036ad361041800f28509077c53c5f2abc4fb0651), [`3f9cca7`](https://github.com/doctor-school/ds-platform/commit/3f9cca7cead1783cf956f9d6fa6249e9246d52e4), [`952645b`](https://github.com/doctor-school/ds-platform/commit/952645b4ea780989996d4a1e00a18ec8e0718fde), [`0cbe990`](https://github.com/doctor-school/ds-platform/commit/0cbe9904884bcf6d6b2e4801e3f85726be549cc7)]:
  - @ds/design-system@1.3.0
  - @ds/schemas@1.4.0

## 0.0.10

### Patch Changes

- Updated dependencies [[`0a49a96`](https://github.com/doctor-school/ds-platform/commit/0a49a9678325f66e56b5ea4c35c28d8a2d5a9344)]:
  - @ds/schemas@1.3.0
  - @ds/design-system@1.2.1

## 0.0.9

### Patch Changes

- Updated dependencies [[`33f2156`](https://github.com/doctor-school/ds-platform/commit/33f2156dfb2da61cfd5e7657d7a158eaa25122eb), [`325fef7`](https://github.com/doctor-school/ds-platform/commit/325fef762d4f36db282d2d6d07905145584673f8)]:
  - @ds/schemas@1.2.0
  - @ds/design-system@1.2.0

## 0.0.8

### Patch Changes

- Updated dependencies [[`3dd3039`](https://github.com/doctor-school/ds-platform/commit/3dd303994ae9f7b439bd85282938940fbde36ab4)]:
  - @ds/design-system@1.1.0

## 0.0.7

### Patch Changes

- Updated dependencies [[`29ae731`](https://github.com/doctor-school/ds-platform/commit/29ae731096a929745d64800e97d059bded702605), [`54e425d`](https://github.com/doctor-school/ds-platform/commit/54e425dda80c41de342e87c3b405bc7c1606197f)]:
  - @ds/schemas@1.1.0
  - @ds/design-system@1.0.0

## 0.0.6

### Patch Changes

- Updated dependencies [[`774f018`](https://github.com/doctor-school/ds-platform/commit/774f01864032e0f95d5f11d56ec7e784ebc8d70a), [`70f5e3e`](https://github.com/doctor-school/ds-platform/commit/70f5e3e80c90a1738096c2909165a682dd6ee9c7), [`67b3da5`](https://github.com/doctor-school/ds-platform/commit/67b3da505dcfc35fac2b7ba7dd13e6d8d0bcec1e), [`ce4b05d`](https://github.com/doctor-school/ds-platform/commit/ce4b05dd06d5d0c2ed39e04b87f7cca2d396185b), [`1547fa4`](https://github.com/doctor-school/ds-platform/commit/1547fa4afa1ffcf84290e28a9b2eef368743763c), [`31b97f2`](https://github.com/doctor-school/ds-platform/commit/31b97f246adfad18d56c336a6559234b1a26c26a), [`e3ce9eb`](https://github.com/doctor-school/ds-platform/commit/e3ce9eb7780d283d52e32321e1fc145ec1720981), [`59bbc2e`](https://github.com/doctor-school/ds-platform/commit/59bbc2ed5ff990402c97f755b230a03696c84ff3), [`f20f1da`](https://github.com/doctor-school/ds-platform/commit/f20f1da596fce75b03c6696b968e52f95566934c), [`b46b15a`](https://github.com/doctor-school/ds-platform/commit/b46b15ad2e7b37d0129db0461240979544438c10), [`2993933`](https://github.com/doctor-school/ds-platform/commit/29939330ee4c3e904842e699e512fe632d8deb9f), [`1b80b39`](https://github.com/doctor-school/ds-platform/commit/1b80b39a7e69c490425d96fd0eedab1bb63d24e7), [`c99ba53`](https://github.com/doctor-school/ds-platform/commit/c99ba534eb7b7e3b1816b43baa7b645edec98550), [`074d2e7`](https://github.com/doctor-school/ds-platform/commit/074d2e78c828fe86687c31038ed61e7285e681d9), [`ae1465d`](https://github.com/doctor-school/ds-platform/commit/ae1465d24c3aa4e9cabe13e8f5036bebb3852180), [`bac9f1e`](https://github.com/doctor-school/ds-platform/commit/bac9f1eaceca4fb20da17b4e1bdba5fe8effdd66), [`05f0964`](https://github.com/doctor-school/ds-platform/commit/05f0964d92f288ba58e05364e82ae01076afb9e2), [`da579b0`](https://github.com/doctor-school/ds-platform/commit/da579b0450b90ea48e40c37f5c7051b3e32e6f75), [`6bdb1c3`](https://github.com/doctor-school/ds-platform/commit/6bdb1c308506b5a5394cfa38fb6c7fd600a4e87a), [`c959008`](https://github.com/doctor-school/ds-platform/commit/c9590083f62c08b274311dbfe101ba914425d873), [`9d5fc7c`](https://github.com/doctor-school/ds-platform/commit/9d5fc7c14cc44a0e4db071329e8581ddc3d5a211)]:
  - @ds/design-system@0.8.0
  - @ds/schemas@1.0.0

## 0.0.5

### Patch Changes

- Updated dependencies [[`73dcd7f`](https://github.com/doctor-school/ds-platform/commit/73dcd7f1c9b16d7b008f9e5015fe34531eac66fa)]:
  - @ds/design-system@0.7.0

## 0.0.4

### Patch Changes

- Updated dependencies [[`2dbd927`](https://github.com/doctor-school/ds-platform/commit/2dbd927442738b81d533492563482da36a811b93), [`63e72ce`](https://github.com/doctor-school/ds-platform/commit/63e72ce6667e233eb05e3733a73778f31a216298), [`8ae9f6f`](https://github.com/doctor-school/ds-platform/commit/8ae9f6f448896e6aca92f24cee2264dc95bbf796), [`2e95bcd`](https://github.com/doctor-school/ds-platform/commit/2e95bcd2892b4fe56895d5561a0980b9aaf75a69), [`42ce21f`](https://github.com/doctor-school/ds-platform/commit/42ce21f6999cea3f784d5d051cb53ce43dbd2031), [`d7327b4`](https://github.com/doctor-school/ds-platform/commit/d7327b440490d50e8e146b6649e6778f18b01cf9), [`3812ebb`](https://github.com/doctor-school/ds-platform/commit/3812ebb910ff24efc7012b3e44cdf0b477f29e53), [`c58320b`](https://github.com/doctor-school/ds-platform/commit/c58320b97509472f15fbc5e73406ba758855e76d)]:
  - @ds/design-system@0.6.0

## 0.0.3

### Patch Changes

- Updated dependencies [[`88514b6`](https://github.com/doctor-school/ds-platform/commit/88514b60c93d47805dcc71539e84f89f8b2edda8)]:
  - @ds/schemas@0.9.0
  - @ds/design-system@0.5.2

## 0.0.2

### Patch Changes

- Updated dependencies [[`18de7ef`](https://github.com/doctor-school/ds-platform/commit/18de7ef2a24bbbe5b69d73ca6a1837e864d53437)]:
  - @ds/design-system@0.5.1

## 0.0.1

### Patch Changes

- Updated dependencies [[`25a22ca`](https://github.com/doctor-school/ds-platform/commit/25a22ca0b71961ce599cf8b891595d59736c87a6)]:
  - @ds/design-system@0.5.0
