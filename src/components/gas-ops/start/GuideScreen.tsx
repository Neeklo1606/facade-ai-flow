/**
 * Инструкция контура газа (ADR-044, F2, п. 3; ADR-096). Вкладки: «Показ клиенту», семь ролей
 * демо и «Как считается». Шаг тремя строками: что сделать, куда нажать, что получится; рядом
 * снимок экрана демо и «Открыть этот экран»: переход на экран с `?tour=<цель>`, оболочка
 * подсвечивает элемент `data-tour` 4 секунды. Шаг другой роли сначала меняет роль.
 *
 * Чек-листы Checklist Design: Onboarding (сколько шагов и где вы, первое действие, «Начать
 * показ»), Tabs (подписи одним словом, вкладка в адресе) и Empty State (снимка нет: подпись
 * вместо пустой рамки).
 *
 * Печать: все вкладки подряд, без оболочки и кнопок, тёмным по белому в любой теме.
 */
import { useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, CornerDownLeft, Download, ImageOff, Play } from "lucide-react";
import { useMemo, useState, type MouseEvent } from "react";
import { fmtHours, fmtRate, fmtRub, useGasActor, type Role } from "@/api/gas-ops";
import { useRoleSwitch } from "@/components/gas-ops/shell/use-role-switch";
import { ScreenActions } from "@/components/gas-ops/shell/screen-header";
import { Button } from "@/components/ui/button";
import { demoShow } from "@/api/config";
import { workingContour } from "@/lib/cabinet";
import { useGasBrand, useGasContour } from "@/lib/gas-ops/contour";
import { FROZEN_ROLES, GAS_ONLY_KEY, gasOnlyEnabled } from "@/lib/gas-ops/gas-only";
import {
  GUIDE_SECTIONS,
  GUIDE_SHOT_SIZE,
  guideShot,
  type GuideSection,
  type GuideStep,
} from "@/lib/gas-ops/guide-steps";
import { gasScreenOf, roleInitial, screensFor } from "@/lib/gas-ops/screens";
import { startTour } from "@/lib/gas-ops/tour";
import { calcExample, calcSampleOf } from "@/lib/gas-ops/start-examples";
import { cn } from "@/lib/utils";
import { defaultGuideTab, guideTabsFor, type GuideTab } from "./guide-tabs";

const SHOW_STYLE = `
@media print {
  .gas-shell > aside, .gas-shell header, .gas-shell nav, [data-gas-tour], [data-sonner-toaster] { display: none !important; }
  html, body, .gas-shell, #gas-main { background: #fff !important; }
  #gas-main { padding: 0 !important; }
  .gas-guide {
    --text: #141210; --text-2: #3b3530; --text-3: #5d554e;
    --surface: #fff; --surface-2: #f3efea; --surface-3: #e9e3dc;
    --orange: #b23a07; --lift-1: none;
    color: #141210;
  }
  .gas-guide-step { break-inside: avoid; }
}
`;

export function GuideScreen({
  tab: chosen,
  onTab,
}: {
  tab: GuideTab | undefined;
  onTab: (tab: GuideTab) => void;
}) {
  const brand = useGasBrand();
  const actor = useGasActor();
  const contour = useGasContour().kind;
  /*
   * Снабжение, ПТО и прораб: в публичном демо их вкладки есть всегда, экран откроется на эту
   * сессию, как плитка на /demo. У заказчика под флагом газового контура их нет вовсе
   */
  const tabs = guideTabsFor({
    show: demoShow,
    frozenRoles: !workingContour && (contour === "public" || !gasOnlyEnabled()),
  });
  const tab =
    chosen && tabs.some((t) => t.key === chosen) ? chosen : defaultGuideTab(actor.role, tabs);
  const sections = GUIDE_SECTIONS.filter((section) => tabs.some((t) => t.key === section.tab));

  return (
    <div className="gas-guide flex flex-col gap-6">
      <style>{SHOW_STYLE}</style>

      <div className="hidden print:block">
        <p className="text-title">Инструкция: {brand.product}</p>
        <p className="text-meta mt-1 text-text-3">
          {brand.client}. Демонстрация на данных за {brand.periodLabel}.
        </p>
      </div>

      {/* PDF вторичным действием в шапке экрана: строка вкладок целиком под роли */}
      <ScreenActions>
        <Button variant="outline" onClick={() => window.print()} className="print:hidden">
          <Download aria-hidden />
          Сохранить инструкцию в PDF
        </Button>
      </ScreenActions>

      <div className="-mx-gutter min-w-0 overflow-x-auto px-gutter pb-1 lg:mx-0 lg:px-0 print:hidden">
        <div role="tablist" aria-label="Роли инструкции" className="seg">
          {tabs.map((item) => (
            <button
              key={item.key}
              type="button"
              role="tab"
              id={`guide-tab-${item.key}`}
              aria-controls={`guide-panel-${item.key}`}
              aria-selected={tab === item.key}
              onClick={() => onTab(item.key)}
              className="seg-item focus-ring min-h-11 whitespace-nowrap"
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {sections.map((section) => (
        <section
          key={section.tab}
          role="tabpanel"
          id={`guide-panel-${section.tab}`}
          aria-labelledby={`guide-tab-${section.tab}`}
          className={cn(
            tab === section.tab ? "block" : "hidden",
            "print:block print:break-before-page first-of-type:print:break-before-auto",
          )}
        >
          <h2 className="text-heading mb-4 hidden print:block">{section.label}</h2>
          <SectionIntro section={section} />
          <GuideSteps section={section} />
        </section>
      ))}

      <section
        role="tabpanel"
        id="guide-panel-calc"
        aria-labelledby="guide-tab-calc"
        className={cn(tab === "calc" ? "block" : "hidden", "print:block print:break-before-page")}
      >
        <h2 className="text-heading mb-4 hidden print:block">Как считается</h2>
        <CalcPanel />
      </section>
    </div>
  );
}

/** Кто это, сколько шагов и, у показа, запуск тура: одна строка над шагами */
function SectionIntro({ section }: { section: GuideSection }) {
  const role: Role | null = section.tab === "show" ? null : (section.tab as Role);
  return (
    <div className="mb-4 flex flex-col gap-3 px-1 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-4">
        <span
          aria-hidden
          className="text-heading grid size-12 shrink-0 place-items-center rounded-full bg-pill text-pill-text print:hidden"
        >
          {role ? roleInitial(role) : <Play className="size-5" />}
        </span>
        <p className="text-body min-w-0 text-text-2">
          <span className="font-semibold text-text">{section.label}.</span> {section.intro}{" "}
          <span className="text-text-3">Шагов: {section.steps.length}.</span>
        </p>
      </div>
      {section.tab === "show" ? (
        <Button
          variant="outline"
          onClick={() => startTour("show")}
          className="shrink-0 self-start sm:self-auto print:hidden"
        >
          <Play aria-hidden />
          Показать за 3 минуты туром
        </Button>
      ) : null}
    </div>
  );
}

/** Адрес шага с подсветкой цели под ширину экрана */
function stepHref(step: GuideStep, desktop: boolean) {
  // Без `data-tour` подсвечивается кнопка из «куда нажать» по надписи
  const target = !step.tour
    ? step.spot
      ? `text:${step.spot}`
      : null
    : typeof step.tour === "string"
      ? step.tour
      : desktop
        ? step.tour.desktop
        : step.tour.mobile;
  if (!target) return step.to;
  return `${step.to}${step.to.includes("?") ? "&" : "?"}tour=${encodeURIComponent(target)}`;
}

function GuideSteps({ section }: { section: GuideSection }) {
  const actor = useGasActor();
  const contour = useGasContour().kind;
  const switchRole = useRoleSwitch();
  const navigate = useNavigate();
  const allowed = new Set(screensFor(actor.role, contour).map((screen) => screen.to));

  /** Экран можно открыть: свой, или в демо через смену роли */
  const canOpen = (step: GuideStep) => !workingContour || allowed.has(step.to);

  const open = async (event: MouseEvent<HTMLAnchorElement>, step: GuideStep) => {
    // Ctrl/Cmd и средняя кнопка: новая вкладка браузера, как у обычной ссылки
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    const desktop = window.matchMedia("(min-width: 1024px)").matches;
    if (actor.role !== step.role && !workingContour) {
      // Снабжение, ПТО и прораб открываются на эту сессию вкладки, как плитки /demo (ADR-067)
      if (FROZEN_ROLES.includes(step.role)) {
        try {
          window.sessionStorage.setItem(GAS_ONLY_KEY, "0");
        } catch {
          // Приватный режим: роль не сменится, экран откроется своей ролью
        }
      }
      const ok = await switchRole(step.role, { stay: true });
      if (!ok) return;
    }
    await navigate({ href: stepHref(step, desktop) });
  };

  return (
    <ol className="flex flex-col gap-3">
      {section.steps.map((step, index) => (
        <li
          key={step.id}
          className="gas-guide-step card-v3 grid gap-4 p-4 sm:p-5 lg:grid-cols-2 lg:gap-6 print:shadow-none"
        >
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex items-start gap-3">
              <span
                aria-label={`Шаг ${index + 1} из ${section.steps.length}`}
                className="text-body-strong tnum grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 font-semibold text-text-2"
              >
                {index + 1}
              </span>
              <h3 className="text-heading min-w-0 pt-1">{step.title}</h3>
            </div>
            <dl className="text-body flex flex-col gap-2">
              <div>
                <dt className="text-meta text-text-3">Куда нажать</dt>
                <dd className="text-text">{step.where}</dd>
              </div>
              <div>
                <dt className="text-meta text-text-3">Что получится</dt>
                <dd className="text-text-2">{step.result}</dd>
              </div>
              {step.back ? (
                <div className="rounded-control bg-surface-2 px-3 py-2">
                  <dt className="text-meta flex items-center gap-1.5 text-text-3">
                    <CornerDownLeft className="size-3.5" aria-hidden />
                    Как вернуться к записи
                  </dt>
                  <dd className="text-text-2">{step.back}</dd>
                </div>
              ) : null}
            </dl>
            <p className="text-meta text-text-3">
              {section.tab === "show" ? `Роль: ${roleLabel(step.role)}. ` : ""}Экран «
              {gasScreenOf(step.to.split("?")[0] ?? step.to).title}».
            </p>
            {canOpen(step) ? (
              <Button variant="outline" asChild className="self-start print:hidden">
                <a
                  href={stepHref(step, true)}
                  data-testid="guide-show"
                  onClick={(event) => void open(event, step)}
                >
                  Открыть этот экран
                  <ArrowUpRight aria-hidden />
                </a>
              </Button>
            ) : null}
          </div>
          <StepShot step={step} />
        </li>
      ))}
    </ol>
  );
}

const roleLabel = (role: Role) =>
  GUIDE_SECTIONS.find((section) => section.tab === role)?.label.toLowerCase() ?? role;

/** Снимок экрана демо. Нет файла: подпись вместо пустой рамки (чек-лист Empty State) */
function StepShot({ step }: { step: GuideStep }) {
  const [failed, setFailed] = useState(false);
  const size = step.phone ? GUIDE_SHOT_SIZE.phone : GUIDE_SHOT_SIZE.desktop;
  const src = guideShot(step);
  return (
    <figure
      className={cn(
        "min-w-0 self-start",
        step.phone ? "mx-auto w-full max-w-60 lg:mx-0 lg:justify-self-center" : "w-full",
      )}
    >
      {failed ? (
        <div className="grid aspect-video place-items-center rounded-control border border-dashed border-line-2 p-4 text-center">
          <span className="text-meta flex flex-col items-center gap-2 text-text-3">
            <ImageOff className="size-5" aria-hidden />
            Снимок экрана не загрузился. Откройте экран кнопкой рядом.
          </span>
        </div>
      ) : (
        <a href={src} target="_blank" rel="noreferrer" className="block focus-ring rounded-control">
          <img
            src={src}
            alt={`Снимок экрана: ${step.title}`}
            width={size.width}
            height={size.height}
            loading="lazy"
            decoding="async"
            onError={() => setFailed(true)}
            className="h-auto w-full rounded-control border border-line bg-surface-2"
          />
        </a>
      )}
      <figcaption className="text-meta mt-1.5 text-text-3">
        Снимок демо. Нажмите, чтобы открыть крупно.
      </figcaption>
    </figure>
  );
}

function CalcPanel() {
  const { report } = useGasContour();
  const calc = useMemo(() => calcExample(calcSampleOf(report.entries)), [report]);
  const EXAMPLE_MINUTES = calc.minutes;
  const EXAMPLE_AMOUNT = calc.amountRub;

  const formulas = [
    {
      name: "Минуты смены",
      formula: "окончание − начало − перерыв",
      example: `08:30–11:40 без перерыва = ${calc.shiftMinutes ?? "–"} мин`,
    },
    {
      name: "Часы",
      formula: "минуты / 60, два знака только для показа",
      example: `${EXAMPLE_MINUTES} мин = ${fmtHours(calc.hours)}`,
    },
    {
      name: "Доходность часа",
      formula: "сумма / (минуты / 60)",
      example: `${fmtRub(EXAMPLE_AMOUNT)} / (${EXAMPLE_MINUTES} / 60) = ${fmtRate(calc.rate)}`,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <ol className="grid gap-3 lg:grid-cols-3">
        {formulas.map((item, index) => (
          <li
            key={item.name}
            className="gas-guide-step card-v3 flex flex-col gap-2 p-5 print:shadow-none"
          >
            <span className="text-meta-strong tnum font-semibold text-orange">0{index + 1}</span>
            <span className="text-heading">{item.name}</span>
            <span className="text-body text-text-2">{item.formula}</span>
            <span className="text-body-strong tnum mt-2 rounded-[var(--r-md)] bg-surface-2 px-3 py-2.5 font-medium">
              {item.example}
            </span>
          </li>
        ))}
      </ol>

      <article className="gas-guide-step surface-1 p-card">
        <h3 className="text-heading">
          Почему не {fmtRub(EXAMPLE_AMOUNT)} / {fmtHours(calc.shownHours).replace(" ч", "")}
        </h3>
        <p className="text-body mt-2 max-w-[720px] text-text-2">
          {fmtHours(calc.shownHours)} это округление: за ним{" "}
          {calc.minutesBehindShown.toLocaleString("ru-RU")} мин, а не {EXAMPLE_MINUTES}. Деление на
          округлённые часы даёт {fmtRate(calc.naiveRate)} вместо {fmtRate(calc.rate)}, разница{" "}
          {fmtRate(calc.naiveRate - calc.rate)}. В вашем файле доходность сходится с расчётом от
          минут в 82 строках из 84 и ни в одной с расчётом от округлённых часов.
        </p>
        <dl className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-[var(--r-lg)] bg-surface p-4">
            <dt className="text-meta text-text-3">От минут, так считает система</dt>
            <dd className="mt-1 text-hero">{fmtRate(calc.rate)}</dd>
          </div>
          <div className="rounded-[var(--r-lg)] bg-surface/60 p-4">
            <dt className="text-meta text-text-3">От округлённых часов</dt>
            <dd className="text-title tnum mt-1 text-text-3 line-through decoration-2">
              {fmtRate(calc.naiveRate)}
            </dd>
          </div>
        </dl>
      </article>

      <article className="gas-guide-step card-v3 p-5 sm:p-7 print:shadow-none">
        <h3 className="text-heading">Итоги снизу вверх</h3>
        <ul className="text-body mt-3 flex flex-col gap-2 text-text-2">
          <li>Адрес → бригада → группа → день → неделя. Каждый уровень это сумма уровня ниже.</li>
          <li>
            Группа это сумма своих бригад. Если в бригаде несколько сотрудников, сумма бригады не
            удваивается.
          </li>
          <li>
            Доходность итоговой строки это её сумма, делённая на её часы от минут, а не среднее по
            строкам.
          </li>
          <li>Числа «Итого» из файла в расчёт не берутся: система пересчитывает их сама.</li>
        </ul>
      </article>
    </div>
  );
}
