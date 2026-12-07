# Бест-практики для плана v5.2 / v5.3 — сводка и источники

**7 декабря 2026.** Документ к ТЗ v2.2 / v2.3 (§19) и плану v5.2 / v5.3. Вечером 7 декабря Сергей принял оба предложения (см. ниже); сами источники не менялись. Для каждого пункта плана (R01–R19, Q01–Q113) мы искали, как ту же задачу решают известные студии, движки и руководства, и записали вывод в блок «Бест-практика» пункта. Здесь — сводка по темам и полный список источников.

## Как проверяли

- Каждую ссылку открыли (curl или чтение страницы) и сверили, что страница говорит то, на что ссылаемся. Цитат и чисел не выдумывали; в блоках — пересказ и ссылка.
- Доклады GDC Vault проверены по странице доклада (название, докладчик, студия, аннотация); содержание видео мы не смотрели и на детали реализации из них не опираемся.
- Страницы Apple HIG рисуются скриптом; их текст сверен через JSON-версию тех же страниц (`developer.apple.com/tutorials/data/design/human-interface-guidelines/<страница>.json`). Статья Maddy Thorson на Medium не отдаётся curl (403) и сверена чтением страницы.
- Вьюпорт «iPhone 11 landscape» 800×364 сверен по дескриптору в установленном `playwright-core` 1.56.1 (`node_modules/playwright-core/lib/server/deviceDescriptorsSource.json`).
- Источник не отменяет правил ТЗ и решений команды; сильные основания поменять решение оформлены как предложения Сергею.

Итого проверенных источников: **83**.

## Сводка по темам

### Цикл, часы и детерминизм

Пункты: R01, R02, R03, R06, R14, Q14, Q15, Q24.

Фиксированный шаг с аккумулятором и интерполяцией по `alpha` (Fiedler) — у нас уже есть (`drainFrame`, 1/60). Riot сделала сервер LoL детерминированным в первую очередь ради быстрых повторяемых тестов по записанным входам (Delta Checker), а расхождения ищет сравнением двух прогонов; восемь разных часов давали тонкие ошибки, поэтому часы свели в одну систему, где часы UI отделены от часов игры. Наш план (эталонные поездки, seed и запись входов, запрет `Date.now`/`Math.random` в симуляции линтером, анимации от `sim.t`) совпадает. Добавлено: проверка частот 75 и 144 Гц (MDN).

Источники: [Fix Your Timestep!](https://gafferongames.com/post/fix_your_timestep/); [Deterministic Lockstep](https://gafferongames.com/post/deterministic_lockstep/); [GPP: Game Loop](https://gameprogrammingpatterns.com/game-loop.html); [GPP: Command](https://gameprogrammingpatterns.com/command.html); [Riot: Determinism in LoL, Introduction](https://technology.riotgames.com/news/determinism-league-legends-introduction); [Riot: Determinism in LoL, Implementation](https://technology.riotgames.com/news/determinism-league-legends-implementation); [Riot: Unified Clock](https://technology.riotgames.com/news/determinism-league-legends-unified-clock); [Riot: Fixing Divergences](https://technology.riotgames.com/news/determinism-league-legends-fixing-divergences); [MDN: requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame); [ESLint: no-restricted-properties](https://eslint.org/docs/latest/rules/no-restricted-properties).

### Архитектура и структура кода

Пункты: R07, R10, R11, R12, R13, Q65, Q84, Q85, Q101, Q102.

Паттерны из «Game Programming Patterns»: события для звука — Observer и Event Queue с одной точкой опустошения; фазы — State с таблицей переходов; контент — Type Object (данными, не кодом). Миграции сохранений — по номеру версии и по порядку (Factorio). Рефакторинг — маленькими шагами, сохраняющими поведение (Fowler). Совпадает.

Источники: [GPP: Observer](https://gameprogrammingpatterns.com/observer.html); [GPP: Event Queue](https://gameprogrammingpatterns.com/event-queue.html); [GPP: State](https://gameprogrammingpatterns.com/state.html); [GPP: Type Object](https://gameprogrammingpatterns.com/type-object.html); [GPP: Double Buffer](https://gameprogrammingpatterns.com/double-buffer.html); [GPP: Update Method](https://gameprogrammingpatterns.com/update-method.html); [Factorio: Migrations](https://lua-api.factorio.com/latest/auxiliary/migrations.html); [Refactoring](https://refactoring.com/).

### Тесты, CI и нестабильность

Пункты: Q03, Q06, R04, R05, R08, R09, R16, R17, R18, R19, Q104.

Характеризационные тесты перед переделкой (Feathers); автоматические тесты геймплея с самого начала (Rare, Sea of Thieves); снимки с допуском (Playwright); веб-проверки с ожиданием вместо пауз; нестабильность в Google — около 1,5 % прогонов и около 16 % тестов. Изменено: в CI `retries: 1` и `failOnFlakyTests: true` (R18), путь артефактов через `outputDir` (Q03).

Источники: [Characterization test](https://en.wikipedia.org/wiki/Characterization_test); [Rare, GDC 2019: Automated Testing of Gameplay Features in Sea of Thieves](https://www.gdcvault.com/play/1026366/Automated-Testing-of-Gameplay-Features); [Playwright: Visual comparisons](https://playwright.dev/docs/test-snapshots); [Playwright: Best Practices](https://playwright.dev/docs/best-practices); [Playwright: Retries](https://playwright.dev/docs/test-retries); [Playwright: TestConfig](https://playwright.dev/docs/api/class-testconfig); [Google Testing Blog: Flaky Tests at Google](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html); [ESLint: Configuration Files](https://eslint.org/docs/latest/use/configure/configuration-files); [TypeScript: JS Projects Utilizing TypeScript](https://www.typescriptlang.org/docs/handbook/intro-to-js-ts.html).

### Пиксельная камера и слои

Пункты: Q12, Q13, Q98, Q99, Q100, Q107.

Celeste держит позицию целой, а дробный остаток копит; Unity Pixel Perfect рисует сцену в низком разрешении и увеличивает целым множителем. Статичное рисуют в offscreen (MDN). Камера смотрит вперёд по движению (Keren: в Defender — примерно на четверть экрана) и сглаживается. Наш сдвиг готового кадра на дробный остаток — своё решение, его держат тесты и эталоны кадров.

Источники: [Maddy Thorson: Celeste & TowerFall Physics](https://maddythorson.medium.com/celeste-and-towerfall-physics-d24bd2ae0fc5); [Unity 2D Pixel Perfect](https://docs.unity3d.com/Packages/com.unity.2d.pixel-perfect@5.0/manual/index.html); [MDN: Optimizing canvas](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Optimizing_canvas); [MDN: imageSmoothingEnabled](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/imageSmoothingEnabled); [Itay Keren: Scroll Back](https://www.gamedeveloper.com/design/scroll-back-the-theory-and-practice-of-cameras-in-side-scrollers); [Squirrel Eiserloh, GDC 2016: Juicing Your Cameras With Math](https://www.gdcvault.com/play/1023146/Math-for-Game-Programmers-Juicing); [Aseprite: Sprite Sheet](https://www.aseprite.org/docs/sprite-sheet/).

### Движение машины и рулевое

Пункты: Q16, Q17, Q18, Q19, Q20, Q21, Q22, Q25, Q44, Q106, Q109, Q112.

Reynolds: arrival (скорость падает к цели внутри радиуса торможения), obstacle avoidance и path following по предсказанному положению чуть впереди. Переключение кадров — с гистерезисом (триггер Шмитта). Пол тормоза, задний ход перед объездом и 250 мс удержания — решения команды без внешнего прецедента.

Источники: [Craig Reynolds: Steering Behaviors](https://www.red3d.com/cwr/steer/gdc99/); [Schmitt trigger (гистерезис)](https://en.wikipedia.org/wiki/Schmitt_trigger); [Steve Swink: Game Feel](https://www.gamedeveloper.com/design/game-feel-the-secret-ingredient).

### Телефон: ввод, ориентация, вибрация, производительность

Пункты: Q01, Q02, Q04, Q05, Q07, Q26, Q103.

Пауза — в обработчике событий (Page Visibility, pagehide, Screen Orientation); системные жесты гасятся CSS (`-webkit-touch-callout`, `user-select`, `touch-action`); Vibration API в Safari нет — решаем по наличию функции. web.dev: работа кадра — около 10 мс из 16,7. Изменено: ориентир p95 `lastFrameMs` ≤ 10 мс на телефоне (Q26, Q103). Отсчёт после паузы (Q05) — без проверенного прецедента.

Источники: [MDN: Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API); [MDN: pagehide](https://developer.mozilla.org/en-US/docs/Web/API/Window/pagehide_event); [MDN: Screen Orientation API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Orientation_API); [MDN: -webkit-touch-callout](https://developer.mozilla.org/en-US/docs/Web/CSS/-webkit-touch-callout); [MDN: user-select](https://developer.mozilla.org/en-US/docs/Web/CSS/user-select); [MDN: touch-action](https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action); [MDN: Pointer events](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events); [MDN: Vibration API](https://developer.mozilla.org/en-US/docs/Web/API/Vibration_API); [Can I use: Vibration API](https://caniuse.com/vibration); [Apple HIG: Playing haptics](https://developer.apple.com/design/human-interface-guidelines/playing-haptics); [web.dev: Rendering performance](https://web.dev/articles/rendering-performance); [GPP: Dirty Flag](https://gameprogrammingpatterns.com/dirty-flag.html).

### Доступность, текст и кнопки

Пункты: Q08, Q09, Q10, Q11, Q27, Q28, Q29, Q30, Q31, Q32, Q33, Q34, Q36, Q37, Q54, Q56, Q81, Q82, Q83.

Зона касания ≥ 44 pt (Apple HIG) / 44 CSS px (WCAG 2.5.5), зона может быть больше рисунка; текст в iOS по умолчанию 17 pt, минимум 11 pt; Reduce Motion убирает автоматические и повторяющиеся анимации; важное не передаётся только цветом (GAG, Xbox 103); фоновое движение отключаемо (Xbox 117). Изменено: зоны касания 28 нат. px по худшему масштабу 0,404, `PAUSE_BUTTON` ≥ 112×112 px канваса, бак отличим формой. Принято 7 декабря 2026: при `largeUi` шрифт ×8 (200 % от ×4, целая сетка); ×6 отвергнут.

Источники: [Apple HIG: Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility); [Apple HIG: Designing for games](https://developer.apple.com/design/human-interface-guidelines/designing-for-games); [Apple HIG: Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons); [WCAG 2.1: Target Size](https://www.w3.org/WAI/WCAG21/Understanding/target-size.html); [WCAG 2.1: Animation from Interactions](https://www.w3.org/WAI/WCAG21/Understanding/animation-from-interactions.html); [MDN: prefers-reduced-motion](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion); [Game Accessibility Guidelines](https://gameaccessibilityguidelines.com/full-list/); [Xbox Accessibility Guideline 101: Text display](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/101); [Xbox Accessibility Guideline 103: Additional channels for visual and audio cues](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/103); [Xbox Accessibility Guideline 117: Visual distractions and motion settings](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/117); [Playwright: Emulation](https://playwright.dev/docs/emulation); [Ordered dithering](https://en.wikipedia.org/wiki/Ordered_dithering).

### Темп, телеграф и честность опасностей

Пункты: Q40, Q55, Q70, Q71, Q72, Q73, Q74, Q75.

Предупреждение и небольшая задержка делают атаку честной (Stout); сигналы не перекрываются (Birkhead); реакция водителя ≈ 0,7 с ожиданно, ≈ 1,25 с неожиданно, единого стандарта нет (Green) — наши окна 1–1,5 с (поворотник) и 2,6 с («!») выше. AI Director в L4D чередует нарастание, пик, спад и отдых. Числа терпения и «момент доверия» — без прецедента.

Источники: [Enemy Attacks and Telegraphing](https://www.gamedeveloper.com/design/enemy-attacks-and-telegraphing); [Boss Design — Tips from a Combat Designer](https://www.gamedeveloper.com/design/opinion-boss-design---tips-from-a-combat-designer); [Marc Green: Driver Reaction Time](https://www.visualexpert.com/Resources/reactiontime.html); [Valve: The AI Systems of Left 4 Dead](https://steamcdn-a.akamaihd.net/apps/valve/2009/ai_systems_of_l4d_mike_booth.pdf); [The Structure of Fun (Super Mario 3D Land)](https://www.gamedeveloper.com/design/the-structure-of-fun-learning-from-i-super-mario-3d-land-i-s-director).

### Раскладка уровня и города

Пункты: Q76, Q77, Q78, Q79, Q80, Q105, Q113.

Spelunky сначала гарантирует путь решения, потом заполняет остальное — это наш чистый коридор у опасности. У уровня одна главная идея, которую вводят, развивают, переворачивают и завершают (Хаясида, Super Mario 3D Land). Тайлы, объекты и город сверху — Slynyrd.

Источники: [Spelunky Generator Lessons](https://tinysubversions.com/spelunkyGen/); [The Structure of Fun (Super Mario 3D Land)](https://www.gamedeveloper.com/design/the-structure-of-fun-learning-from-i-super-mario-3d-land-i-s-director); [Valve: The AI Systems of Left 4 Dead](https://steamcdn-a.akamaihd.net/apps/valve/2009/ai_systems_of_l4d_mike_booth.pdf); [Slynyrd: Pixelblog 20 — Top Down Tiles](https://www.slynyrd.com/blog/2019/8/27/pixelblog-20-top-down-tiles); [Slynyrd: Pixelblog 21 — Top Down Objects](https://www.slynyrd.com/blog/2019/9/18/pixelblog-21-top-down-objects); [Slynyrd: Pixelblog 51 — City Builder](https://www.slynyrd.com/blog/2024/7/25/pixelblog-51-city-builder); [Slynyrd: Pixelblog 1 — Color Palettes](https://www.slynyrd.com/blog/2018/1/10/pixelblog-1-color-palettes).

### Анимация персонажей и кабины

Пункты: Q23, Q35, Q38, Q39, Q41, Q42, Q43, Q45, Q46, Q47, Q48, Q49, Q50, Q51, Q52, Q53, Q57, Q58, Q59, Q60, Q61, Q62, Q63, Q64, Q66, Q67, Q68, Q69, Q86, Q87, Q88, Q89, Q90, Q91, Q92, Q108, Q110, Q111.

Двенадцать принципов анимации: anticipation, follow through, secondary action, staging, timing, pose to pose. Slynyrd: 8 кадров шага — баланс для крупной фигуры, в 8-битных JRPG хватало 2; у персонажа сверху минимум 4 направления, сторону отражают. Aseprite: слои, теги (в том числе ping-pong), листы кадров с JSON. Valve выбирает реплику по контексту. Принято 7 декабря 2026: 16 направлений из 9 уникальных кадров горизонтальным отражением, только у симметричной машины (Q108).

Источники: [Twelve basic principles of animation](https://en.wikipedia.org/wiki/Twelve_basic_principles_of_animation); [Adding Weight: Anticipation](https://www.gamedeveloper.com/design/adding-weight-to-your-game-design-part-2-anticipation); [Steve Swink: Game Feel](https://www.gamedeveloper.com/design/game-feel-the-secret-ingredient); [Slynyrd: Pixelblog 8 — Intro to Animation](https://www.slynyrd.com/blog/2018/8/19/pixelblog-8-intro-to-animation); [Slynyrd: Pixelblog 22 — Top Down Character Sprites](https://www.slynyrd.com/blog/2019/10/21/pixelblog-22-top-down-character-sprites); [Slynyrd: Pixelblog 50 — Human Walk Cycle](https://www.slynyrd.com/blog/2024/5/24/pixelblog-50-human-walk-cycle); [Aseprite: Layers](https://www.aseprite.org/docs/layers/); [Aseprite: Tags](https://www.aseprite.org/docs/tags/); [Aseprite: Sprite Sheet](https://www.aseprite.org/docs/sprite-sheet/); [Valve, GDC 2012: AI-driven Dynamic Dialog](https://www.gdcvault.com/play/1015528/AI-driven-Dynamic-Dialog-through); [Maddy Thorson: Celeste & TowerFall Physics](https://maddythorson.medium.com/celeste-and-towerfall-physics-d24bd2ae0fc5).

### Выкладка и удаление старого

Пункты: R15, Q93, Q94, Q95, Q96, Q97.

web.dev: версия в URL позволяет кэшировать надолго, без версии кэш смешивает старое и новое; запасной вариант — import map. Release toggle живёт недолго и удаляется вместе с кодом (Hodgson).

Источники: [web.dev: HTTP cache](https://web.dev/articles/http-cache); [MDN: import maps](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script/type/importmap); [Feature Toggles](https://martinfowler.com/articles/feature-toggles.html); [Refactoring](https://refactoring.com/).

## Выводы по пунктам

| Пункт | Название | Вывод |
|---|---|---|
| Q01 | Поворот в портрет ставит поездку на паузу | совпадает |
| Q02 | Вибрация: строка в настройках только там, где она работает | совпадает |
| Q03 | Путь артефактов e2e из переменной окружения | меняем |
| Q04 | iOS: долгое удержание педали без лупы и меню | совпадает |
| Q05 | Отсчёт «2-1» после паузы | прецедента нет |
| Q06 | Пограничные случаи в e2e: звонок, удар, двойной тап, второй палец | совпадает |
| Q07 | Карточку результата не перерисовывать каждый кадр | совпадает |
| R01 | Эталонные поездки: прогонщик и сравнение | совпадает |
| R02 | Эталонные поездки: набор и журнал расхождений | совпадает |
| R03 | Seed и запись входов поездки в отладке | совпадает |
| R04 | Эталоны кадров: отрисовка в node | частичный |
| R05 | Эталоны кадров: набор кадров | совпадает |
| R06 | Симуляция без часов и случайности: правило линтера и время жеста параметром | совпадает |
| R07 | Границы модулей тестом | частичный |
| R08 | Характеризационные тесты: объезд (`lat.js`) | совпадает |
| R09 | Характеризационные тесты: дрейф и груз | совпадает |
| R10 | События поездки для звука: один сброс (баг второй поездки) | совпадает |
| R11 | Таблица фаз сессии | совпадает |
| R12 | Порядок уроков в одном месте | совпадает |
| R13 | Миграции сохранения и фикстуры | совпадает |
| R14 | «Момент» рисует копию, живая симуляция не трогается | частичный |
| R15 | Деплой: `js/` целиком и версия в импортах | совпадает |
| R16 | ESLint: набор recommended и линт e2e | совпадает |
| R17 | Проверка типов JSDoc для чистых модулей | совпадает |
| R18 | Смоук e2e в CI | меняем |
| R19 | Разбор нестабильных e2e | совпадает |
| Q08 | Макет «Пауза» | меняем |
| Q09 | Макет «Результат» | меняем |
| Q10 | Макет «Гараж» | меняем |
| Q11 | Макет «Настройки» | меняем |
| Q12 | `camSplit`: субпиксельная камера как чистая функция | частичный |
| Q13 | Два слоя мира: прокручиваемый 250×212 и неподвижная машина | совпадает |
| Q14 | Помощник `simulateFrames` и проверки на 30, 60 и 120 Гц | меняем |
| Q15 | Интерполяция всех подвижных: пешеходы, собака, выезжающая машина | совпадает |
| Q16 | Тормоз на городской скорости: пол 5,5 м/с² только в физике | прецедента нет |
| Q17 | `plannedStop`: плановое замедление как чистая функция | совпадает |
| Q18 | Мягкая остановка перед пешеходом и выезжающей машиной | совпадает |
| Q19 | Мягкая остановка перед ямой и пауза объезда от `v = 0` | совпадает |
| Q20 | Объезд ямы: курс не больше 35°, рампы 3 м, ползём 3,0 м/с | совпадает |
| Q21 | Если встали вплотную к яме, Антон сдаёт назад по прямой | прецедента нет |
| Q22 | Кадр поворота корпуса по поперечной скорости | совпадает |
| Q23 | Машина клюёт носом: смещение на тормозе и подпрыгивание | совпадает |
| Q24 | Анимации поездки считаются от `sim.t`, а не от `state.now` | совпадает |
| Q25 | Минимальное удержание поз 250 мс: `js/pose-hold.js` | частичный |
| Q26 | Оверлей `?debug=fps` и e2e на 30 и 120 Гц | меняем |
| Q27 | Весь текст ×4 и перенос строк `wrapPixelText` | меняем |
| Q28 | Подсказка и кнопка «МОМЕНТ» в пиксельном тексте | совпадает |
| Q29 | Переход между экранами: модуль, маски, тесты | совпадает |
| Q30 | Каркас `pixel-screens.js` и экран паузы | меняем |
| Q31 | Экран результата в пикселе | меняем |
| Q32 | Экран гаража в пикселе | меняем |
| Q33 | Экран настроек в пикселе и «крупный текст» | меняем |
| Q34 | Подключить переходы и защиту от двойных тапов | частичный |
| Q35 | Яма: пиксельный спрайт по размеру коллайдера | прецедента нет |
| Q36 | Крышка люка: спрайт, отличимый от декоративного люка | совпадает |
| Q37 | Цвет опасного бака | меняем |
| Q38 | Шаг пешеходов и собаки: лист кадров | совпадает |
| Q39 | Шаг по пройденному пути, своя фаза у каждого пешехода | прецедента нет |
| Q40 | Поворотник выезжающей машины | совпадает |
| Q41 | Диагональные кадры выезда | совпадает |
| Q42 | Нарезка Антона на слои: инструмент и файлы | совпадает |
| Q43 | `js/pixel-cabin.js`: сборка кабины из слоёв | совпадает |
| Q44 | Руль: сигнал в симе (`CFG.wheel`, `sim.wheel`) | частичный |
| Q45 | Руль: лист кадров — 7 положений руля и рук в позе `drive` | прецедента нет |
| Q46 | Руль: руки для `phone` и `drowsy` | частичный |
| Q47 | Руль: подключить рисунок, позы, хотспот гудка | прецедента нет |
| Q48 | Наклон Антона на тормоз: сдвиг тела и головы на 1–2 px | совпадает |
| Q49 | Ремень «натянут» и жест резкого тормоза | совпадает |
| Q50 | Своя картинка: `focused`, `earnest`, `preen`, `proud` | совпадает |
| Q51 | Своя картинка: `annoyed`, `angry`, `furious`, `ashamed` | совпадает |
| Q52 | Своя картинка для `wake` | совпадает |
| Q53 | Новые позы `glance` и `nod` | совпадает |
| Q54 | Иконка над головой: телефон или «Z» | совпадает |
| Q55 | Взгляд: честный «Я САМ!» против блефа «ДА Я ВИЖУ!» | совпадает |
| Q56 | Моргание и дыхание Антона | совпадает |
| Q57 | Жесты `preen`, `furious`, `wake`, `stow` | совпадает |
| Q58 | Сонные клипы | совпадает |
| Q59 | Дизер 2 × 60 мс для остальных смен поз | совпадает |
| Q60 | Промежуточные кадры для крупных смен поз | совпадает |
| Q61 | Пары кадров ЩАС, SORRY, YAWN, DROP → циклы из 3–4 кадров | совпадает |
| Q62 | Реплика при ударе сразу заменяет старую | частичный |
| Q63 | Груз в кабине: торт и рыба, три состояния | прецедента нет |
| Q64 | Груз в кабине: рисунок и реакции | прецедента нет |
| Q65 | Выбор портрета по `mission.portrait` | совпадает |
| Q66 | Портрет ученика: Мама | совпадает |
| Q67 | Портрет ученика: Геннадий | совпадает |
| Q68 | Портрет ученика: Ася | совпадает |
| Q69 | Портрет ученика: Профи | совпадает |
| Q70 | `validateTimeline` и массив `beats` в данных миссии | совпадает |
| Q71 | Привести 4 урока и «Геннадия» к `validateTimeline` | совпадает |
| Q72 | Телефон: терпение медленнее на 20 %, после тапа −5 | прецедента нет |
| Q73 | Бесконечный режим: отвлечения каждые 250–400 м и спуск до 11 м/с у опасностей | совпадает |
| Q74 | Отвлечение: без тапа — провал, с тапом — успевает | прецедента нет |
| Q75 | Момент доверия в уроках 2–4 (ТЗ §5.4) | прецедента нет |
| Q76 | Правило раскладки: чистый коридор у опасности | совпадает |
| Q77 | Районы бесконечного режима и «события» без опасности | совпадает |
| Q78 | Новые дома: набор | совпадает |
| Q79 | Ларьки и остановка: набор | совпадает |
| Q80 | Генератор на новых спрайтах | совпадает |
| Q81 | Фоновая жизнь: голуби и кошка | совпадает |
| Q82 | Фоновая жизнь: дым из трубы и бельё на ветру | совпадает |
| Q83 | `ambientItems`: фоновая жизнь без влияния на игру | частичный |
| Q84 | Семья `taker` в симе: состояния и вход | совпадает |
| Q85 | Предмет двигается, только если его несёт забиратель | частичный |
| Q86 | Дворник: лист кадров | совпадает |
| Q87 | Дворник: подключение к баку и крышке | совпадает |
| Q88 | Бабка с тележкой: арт и подключение | совпадает |
| Q89 | Голубь: арт и подключение | совпадает |
| Q90 | Мальчик на самокате: арт и подключение | совпадает |
| Q91 | Рабочий: арт и подключение | совпадает |
| Q92 | Кот: арт и подключение | совпадает |
| Q93 | Unit-тесты без classic | совпадает |
| Q94 | e2e без `art=classic` | совпадает |
| Q95 | Вырезать classic: код | совпадает |
| Q96 | Вырезать classic: ассеты и шрифты | совпадает |
| Q97 | Документы после удаления classic | совпадает |
| Q98 | Правая колонка в offscreen | совпадает |
| Q99 | Лента земли — один кэшированный канвас | совпадает |
| Q100 | Атлас спрайтов мира | совпадает |
| Q101 | Распил `pixel-world.js` на модули | совпадает |
| Q102 | Якоря только из манифеста | совпадает |
| Q103 | Бюджет кадра на десктопе и проверка на iPhone 11 | меняем |
| Q104 | Тесты-дыры: «!», позы ↔ `attention`, снимки, ошибка загрузки | совпадает |
| Q105 | План волны 2: граф дорог, перекрёсток, трафик, уровни | прецедента нет |
| Q106 | Граф дорог: рёбра и перекрёстки в симе | совпадает |
| Q107 | Камера волны: упреждение и сглаживание | совпадает |
| Q108 | Кадры корпуса машины на 8 или 16 направлений | предложение Сергею |
| Q109 | Курс машины в симе и выбор кадра корпуса | совпадает |
| Q110 | Руль на повороте: перехват рук и «проскальзывание» | прецедента нет |
| Q111 | Руль на повороте: подключение | прецедента нет |
| Q112 | Трафик: плавные остановки, поворотники, кадры курса | совпадает |
| Q113 | Уровни волны 2 сверх текущих уроков | совпадает |

Подробности — в блоке «Бест-практика» пункта в `docs/plan-etapy.md`.

## Предложения Сергею

Оба предложения приняты 7 декабря 2026 (Сергей: «Принимаем оба, но пока не начинаем доработку»). Записаны в плане v5.3 («Решения команды 2026-12-07») и ТЗ v2.3 §17.2. Код и арт не начинались.

1. **«Крупный текст».** При `largeUi` реплики, подсказки, итоги, подписи кнопок и настроек — ×8. Это 200 % от обычного ×4 и держится на целой сетке (72 px канваса = 18 нат. px). ×6 отвергнут: 150 % (меньше «хотя бы 200 %») и 9×6=54 px канваса не делится на 4. Зоны кнопок +8 нат. px и время ×1,5 остаются. Вёрстка на масштабе 0,404 — в Q27.
2. **Отражение кадров корпуса.** 16 направлений из 9 уникальных горизонтальным отражением, только если машина сверху симметрична (Slynyrd, Pixelblog 22). Поворот спрайта по-прежнему запрещён. Асимметрия (водитель слева, читаемый номер, включённый поворотник, односторонний декор) — отдельным слоем в системе машины или уникальным кадром.

## Полный список источников

| # | Название | Автор / студия | Ссылка |
|---|---|---|---|
| 1 | Fix Your Timestep! | Glenn Fiedler, Gaffer On Games | <https://gafferongames.com/post/fix_your_timestep/> |
| 2 | Deterministic Lockstep | Glenn Fiedler, Gaffer On Games | <https://gafferongames.com/post/deterministic_lockstep/> |
| 3 | Game Programming Patterns — Game Loop | Robert Nystrom | <https://gameprogrammingpatterns.com/game-loop.html> |
| 4 | Game Programming Patterns — Update Method | Robert Nystrom | <https://gameprogrammingpatterns.com/update-method.html> |
| 5 | Game Programming Patterns — State | Robert Nystrom | <https://gameprogrammingpatterns.com/state.html> |
| 6 | Game Programming Patterns — Observer | Robert Nystrom | <https://gameprogrammingpatterns.com/observer.html> |
| 7 | Game Programming Patterns — Event Queue | Robert Nystrom | <https://gameprogrammingpatterns.com/event-queue.html> |
| 8 | Game Programming Patterns — Double Buffer | Robert Nystrom | <https://gameprogrammingpatterns.com/double-buffer.html> |
| 9 | Game Programming Patterns — Command | Robert Nystrom | <https://gameprogrammingpatterns.com/command.html> |
| 10 | Game Programming Patterns — Dirty Flag | Robert Nystrom | <https://gameprogrammingpatterns.com/dirty-flag.html> |
| 11 | Game Programming Patterns — Type Object | Robert Nystrom | <https://gameprogrammingpatterns.com/type-object.html> |
| 12 | Determinism in League of Legends: Introduction | Rick Hoskinson, Riot Games | <https://technology.riotgames.com/news/determinism-league-legends-introduction> |
| 13 | Determinism in League of Legends: Implementation | Rick Hoskinson, Riot Games | <https://technology.riotgames.com/news/determinism-league-legends-implementation> |
| 14 | Determinism in League of Legends: Unified Clock | Rick Hoskinson, Riot Games | <https://technology.riotgames.com/news/determinism-league-legends-unified-clock> |
| 15 | Determinism in League of Legends: Fixing Divergences | Rick Hoskinson, Riot Games | <https://technology.riotgames.com/news/determinism-league-legends-fixing-divergences> |
| 16 | Automated Testing of Gameplay Features in Sea of Thieves (GDC 2019) | Robert Masella, Rare | <https://www.gdcvault.com/play/1026366/Automated-Testing-of-Gameplay-Features> |
| 17 | Replay Technology in Overwatch: Kill Cam, Gameplay, and Highlights (GDC 2017) | Philip Orwig, Blizzard Entertainment | <https://www.gdcvault.com/play/1024053/Replay-Technology-in-Overwatch-Kill> |
| 18 | Scroll Back: The Theory and Practice of Cameras in Side-Scrollers | Itay Keren (Game Developer) | <https://www.gamedeveloper.com/design/scroll-back-the-theory-and-practice-of-cameras-in-side-scrollers> |
| 19 | Math for Game Programmers: Juicing Your Cameras With Math (GDC 2016) | Squirrel Eiserloh, SMU Guildhall | <https://www.gdcvault.com/play/1023146/Math-for-Game-Programmers-Juicing> |
| 20 | Steering Behaviors For Autonomous Characters (GDC 1999) | Craig Reynolds | <https://www.red3d.com/cwr/steer/gdc99/> |
| 21 | Game Feel: The Secret Ingredient | Steve Swink (Game Developer) | <https://www.gamedeveloper.com/design/game-feel-the-secret-ingredient> |
| 22 | Celeste & TowerFall Physics | Maddy Thorson (Extremely OK Games) | <https://maddythorson.medium.com/celeste-and-towerfall-physics-d24bd2ae0fc5> |
| 23 | 2D Pixel Perfect (package manual) | Unity Technologies | <https://docs.unity3d.com/Packages/com.unity.2d.pixel-perfect@5.0/manual/index.html> |
| 24 | Schmitt trigger | Wikipedia | <https://en.wikipedia.org/wiki/Schmitt_trigger> |
| 25 | Driver Reaction Time | Marc Green (Visual Expert) | <https://www.visualexpert.com/Resources/reactiontime.html> |
| 26 | Optimizing canvas | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Optimizing_canvas> |
| 27 | CanvasRenderingContext2D: imageSmoothingEnabled | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/imageSmoothingEnabled> |
| 28 | Window: requestAnimationFrame() | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame> |
| 29 | Page Visibility API | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API> |
| 30 | Window: pagehide event | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/API/Window/pagehide_event> |
| 31 | Screen Orientation API | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/API/Screen_Orientation_API> |
| 32 | Vibration API | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/API/Vibration_API> |
| 33 | Vibration API — browser support | caniuse.com | <https://caniuse.com/vibration> |
| 34 | -webkit-touch-callout | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/CSS/-webkit-touch-callout> |
| 35 | touch-action | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action> |
| 36 | user-select | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/CSS/user-select> |
| 37 | Pointer events | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events> |
| 38 | prefers-reduced-motion | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion> |
| 39 | <script type="importmap"> | MDN Web Docs (Mozilla) | <https://developer.mozilla.org/en-US/docs/Web/HTML/Element/script/type/importmap> |
| 40 | Understanding SC 2.3.3 Animation from Interactions | W3C WAI | <https://www.w3.org/WAI/WCAG21/Understanding/animation-from-interactions.html> |
| 41 | Understanding SC 2.5.5 Target Size | W3C WAI | <https://www.w3.org/WAI/WCAG21/Understanding/target-size.html> |
| 42 | Human Interface Guidelines — Accessibility | Apple | <https://developer.apple.com/design/human-interface-guidelines/accessibility> |
| 43 | Human Interface Guidelines — Designing for games | Apple | <https://developer.apple.com/design/human-interface-guidelines/designing-for-games> |
| 44 | Human Interface Guidelines — Buttons | Apple | <https://developer.apple.com/design/human-interface-guidelines/buttons> |
| 45 | Human Interface Guidelines — Playing haptics | Apple | <https://developer.apple.com/design/human-interface-guidelines/playing-haptics> |
| 46 | Game Accessibility Guidelines — full list | gameaccessibilityguidelines.com | <https://gameaccessibilityguidelines.com/full-list/> |
| 47 | Xbox Accessibility Guideline 101: Text display | Microsoft (Xbox) | <https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/101> |
| 48 | Xbox Accessibility Guideline 103: Additional channels for visual and audio cues | Microsoft (Xbox) | <https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/103> |
| 49 | Xbox Accessibility Guideline 117: Visual distractions and motion settings | Microsoft (Xbox) | <https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/117> |
| 50 | Prevent unnecessary network requests with the HTTP Cache | web.dev (Google) | <https://web.dev/articles/http-cache> |
| 51 | Rendering performance | web.dev (Google) | <https://web.dev/articles/rendering-performance> |
| 52 | JS Projects Utilizing TypeScript (checkJs / JSDoc) | Microsoft (TypeScript handbook) | <https://www.typescriptlang.org/docs/handbook/intro-to-js-ts.html> |
| 53 | no-restricted-properties | ESLint | <https://eslint.org/docs/latest/rules/no-restricted-properties> |
| 54 | Configuration Files (js.configs.recommended) | ESLint | <https://eslint.org/docs/latest/use/configure/configuration-files> |
| 55 | Retries | Microsoft (Playwright) | <https://playwright.dev/docs/test-retries> |
| 56 | Visual comparisons (toHaveScreenshot) | Microsoft (Playwright) | <https://playwright.dev/docs/test-snapshots> |
| 57 | Best Practices | Microsoft (Playwright) | <https://playwright.dev/docs/best-practices> |
| 58 | TestConfig (outputDir, failOnFlakyTests) | Microsoft (Playwright) | <https://playwright.dev/docs/api/class-testconfig> |
| 59 | Emulation (devices) | Microsoft (Playwright) | <https://playwright.dev/docs/emulation> |
| 60 | Flaky Tests at Google and How We Mitigate Them | John Micco, Google | <https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html> |
| 61 | Characterization test (Michael Feathers) | Wikipedia | <https://en.wikipedia.org/wiki/Characterization_test> |
| 62 | Feature Toggles (aka Feature Flags) | Pete Hodgson, martinfowler.com | <https://martinfowler.com/articles/feature-toggles.html> |
| 63 | Refactoring | Martin Fowler | <https://refactoring.com/> |
| 64 | Factorio Lua API — Migrations | Wube Software | <https://lua-api.factorio.com/latest/auxiliary/migrations.html> |
| 65 | Ordered dithering (Bayer matrix) | Wikipedia | <https://en.wikipedia.org/wiki/Ordered_dithering> |
| 66 | The AI Systems of Left 4 Dead (2009) | Michael Booth, Valve | <https://steamcdn-a.akamaihd.net/apps/valve/2009/ai_systems_of_l4d_mike_booth.pdf> |
| 67 | Spelunky Generator Lessons | Darius Kazemi | <https://tinysubversions.com/spelunkyGen/> |
| 68 | The Structure of Fun: Learning from Super Mario 3D Land's Director | Christian Nutt (Game Developer), интервью с Коити Хаясидой, Nintendo | <https://www.gamedeveloper.com/design/the-structure-of-fun-learning-from-i-super-mario-3d-land-i-s-director> |
| 69 | Enemy Attacks and Telegraphing | Mike Stout (Game Developer) | <https://www.gamedeveloper.com/design/enemy-attacks-and-telegraphing> |
| 70 | Opinion: Boss Design — Tips from a Combat Designer | Mike Birkhead (Game Developer) | <https://www.gamedeveloper.com/design/opinion-boss-design---tips-from-a-combat-designer> |
| 71 | Adding Weight to Your Game Design, Part 2: Anticipation | Michael Jungbluth (Game Developer) | <https://www.gamedeveloper.com/design/adding-weight-to-your-game-design-part-2-anticipation> |
| 72 | AI-driven Dynamic Dialog through Fuzzy Pattern Matching (GDC 2012) | Elan Ruskin, Valve | <https://www.gdcvault.com/play/1015528/AI-driven-Dynamic-Dialog-through> |
| 73 | Twelve basic principles of animation (Disney) | Wikipedia | <https://en.wikipedia.org/wiki/Twelve_basic_principles_of_animation> |
| 74 | Aseprite docs — Sprite Sheet | Igara Studio (Aseprite) | <https://www.aseprite.org/docs/sprite-sheet/> |
| 75 | Aseprite docs — Layers | Igara Studio (Aseprite) | <https://www.aseprite.org/docs/layers/> |
| 76 | Aseprite docs — Tags (direction, ping-pong) | Igara Studio (Aseprite) | <https://www.aseprite.org/docs/tags/> |
| 77 | Pixelblog 1 — Color Palettes | Raymond Schlitter (Slynyrd) | <https://www.slynyrd.com/blog/2018/1/10/pixelblog-1-color-palettes> |
| 78 | Pixelblog 8 — Intro to Animation | Raymond Schlitter (Slynyrd) | <https://www.slynyrd.com/blog/2018/8/19/pixelblog-8-intro-to-animation> |
| 79 | Pixelblog 20 — Top Down Tiles | Raymond Schlitter (Slynyrd) | <https://www.slynyrd.com/blog/2019/8/27/pixelblog-20-top-down-tiles> |
| 80 | Pixelblog 21 — Top Down Objects | Raymond Schlitter (Slynyrd) | <https://www.slynyrd.com/blog/2019/9/18/pixelblog-21-top-down-objects> |
| 81 | Pixelblog 22 — Top Down Character Sprites | Raymond Schlitter (Slynyrd) | <https://www.slynyrd.com/blog/2019/10/21/pixelblog-22-top-down-character-sprites> |
| 82 | Pixelblog 50 — Human Walk Cycle | Raymond Schlitter (Slynyrd) | <https://www.slynyrd.com/blog/2024/5/24/pixelblog-50-human-walk-cycle> |
| 83 | Pixelblog 51 — City Builder | Raymond Schlitter (Slynyrd) | <https://www.slynyrd.com/blog/2024/7/25/pixelblog-51-city-builder> |

## Отброшено как непроверяемое

- Пост Лукаса Поупа о дизере в Return of the Obra Dinn на форуме TIGSource — страница отдаёт 403 и автоматическим загрузчикам, содержание не сверено.
- Страница уроков Pedro Medeiros (saint11) — пустая страница или 404.
- Документация Unreal Engine «Animation Warping» — содержимое рисуется скриптом, текст не сверен.
- Документация Unity «Root Motion» — страница есть, но про проскальзывание стоп не говорит; для шага по пути (Q39) не используем.
- Подробности реализации повторов Overwatch — проверена только аннотация доклада.
