# Sign-in card against `design-source/auth.dc.html`

Production build of `apps/login`, backend-free (the tier's own API double; form answers fulfilled at the network edge). Both storefronts, 1280 and 390, light and dark. File names: `<storefront>-<width>-<theme>-<state>.png`; the canvas render of the same state has the prefix `canvas-`. `*-protected` captures run with a captcha site key set and the captcha script blocked.

## The code step is one step

Reached from the password tab (`code-from-password`) and by «По коду» (`code-from-otp-tab`): in all 8 combinations the markup is identical (generated ids and the countdown digits normalised) and the card is pixel-identical (countdown masked).

## Canvas element comparison

Measured on computed styles. «Kit size» = the size of the shared design-system primitive, not changed by this PR.

### Password tab (Вход — Пароль)

| Canvas element                                           | Result                                                                                                                                                                                           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Card: surface, 2px frame, 6px shadow                     | match                                                                                                                                                                                            |
| Icon tile, shield                                        | mismatch (Academy, dark theme only: the glyph is #2D84F2, canvas #6BB1F7; not changed by this PR); doctor and light theme match in colour                                                        |
| «Вход» 26/800, «Доступ к вашему аккаунту Doctor.School.» | match                                                                                                                                                                                            |
| «Способ входа» eyebrow 11/800                            | match                                                                                                                                                                                            |
| Tabs «Пароль» / «По коду»                                | text, order, frame, active state match; mismatch (kit size: 13px and 48px high, canvas 13.5px and 42px; dark inactive tab: page background and #AED4FB text, canvas card background and #D3E8FD) |
| «Электронная почта или телефон», placeholder             | match (44px high, canvas 45px)                                                                                                                                                                   |
| Identifier kept after leaving the code step              | match; a filled field has a dark frame in the app, the canvas keeps the light one (kit state)                                                                                                    |
| «Пароль», «Показать»                                     | match (reveal padding 12px, canvas 14px)                                                                                                                                                         |
| Field error: ⚠ line, 12/700 danger                       | text style match; mismatch (⚠ is drawn as a yellow emoji in Chromium on Windows; canvas: red glyph)                                                                                              |
| «Войти»                                                  | colour, weight, shadow match; mismatch (kit size: 14px and 48px high, canvas 15px and 51px)                                                                                                      |
| «Создать аккаунт», «Забыли пароль?»                      | match in text, colour, weight, order; mismatch (flush with the column edge, canvas insets them by 6px)                                                                                           |

### Code step (ШАГ КОДА), reached from the password tab

| Canvas element                                                      | Result                                                                                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Error plate «Код не подошёл. Проверьте его или запросите новый.»    | text, frame, tint match; mismatch (⚠ yellow emoji, canvas red)                                                                |
| Envelope icon tile                                                  | match                                                                                                                         |
| «Проверьте почту», «Мы отправили код на **address**.»               | match                                                                                                                         |
| No method tabs                                                      | match                                                                                                                         |
| «Код из письма»                                                     | match                                                                                                                         |
| Six cells 40x40, 2px                                                | mismatch (the row is 240px wide, canvas 230px: canvas cells overlap by 2px); focused first cell matches the canvas focus rule |
| «Код действует 5 минут. Не видите письмо — проверьте папку «Спам».» | match in text and style                                                                                                       |
| «Подтвердить и войти»                                               | mismatch (kit size: 14px and 48px high, canvas 15px and 51px); colour, weight, shadow match                                   |
| Captcha slot                                                        | mismatch (with a site key an empty slot adds 16px above the button)                                                           |
| «← Изменить способ»                                                 | match, hover tint and inset focus ring included                                                                               |
| «Отправить снова · N с» / «Отправить снова»                         | match                                                                                                                         |
| «Мы отправили новый код на **address**.»                            | match (13px, canvas 12.5px)                                                                                                   |
| «Код принят — входим…»                                              | mismatch (not drawn on the sign-in step: the accepted code leaves the page at once; not changed by this PR)                   |
| «Создать аккаунт», «Забыли пароль?»                                 | match; same 6px inset difference as above                                                                                     |

### Around the card

| Canvas element                                                    | Result                                                                                      |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Captcha line under the card                                       | match (`*-protected`; drawn only with a site key)                                           |
| Brand panel, 1280: eyebrow, headline, text, footer per storefront | match; mismatch (logo 48px high, canvas 40px)                                               |
| Logo above the card, 390                                          | mismatch (40px high and centred together with the card; canvas 30px at the top of the page) |
| Return-context event card                                         | not driven; not touched by this PR                                                          |

## Driven behavior and interaction evidence

Both storefronts at 1280, light; all checks passed, no page errors.

- «Войти» is busy and disabled while the answer is pending; then the code step opens without a navigation and the door sends no code request of its own.
- SMS chosen earlier on «По коду» does not leak: heading, label and requests are the e-mail ones.
- Focus lands in the code field. Tab order: code, «Подтвердить и войти», «← Изменить способ» (`interaction-back-focus.png`, `interaction-back-hover.png`).
- Empty submit: «Введите код.», nothing sent. Wrong code: one plate, cells emptied, focus back in the field, the code sent once.
- Resend is disabled for 30 s, then sends one e-mail request, shows the notice and restarts the countdown. A failed resend shows its own sentence.
- «← Изменить способ»: password tab, identifier kept, password empty, no error; the tabs still switch; a second entry opens a clean step; an accepted code leaves for the callback.

Observed, the same on the «По коду» path:

- After a refused code, a successful resend leaves «Код не подошёл…» on screen beside «Мы отправили новый код…» (`*-resent-after-wrong-code.png`).
- After «Отправить снова» and after «← Изменить способ» the keyboard focus is on the page body.
