/**
 * «Ждём время» над сеткой табеля (обратная связь 03.12). Смету загрузили, объект завели,
 * бригаду на раздел назначили, а табель пуст: строки дают только записи времени. Блок
 * называет, по какому объекту и от какой бригады ждём время и где его внесут, чтобы пустой
 * табель не выглядел поломкой. Одной строкой, список по кнопке: сетка остаётся на экране.
 * Есть назначенные разделы без записей — список раскрыт сразу, они первыми. Скрыт, когда ждать нечего.
 */
import { Link } from "@tanstack/react-router";
import { Clock, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useGasActor, type AwaitingTimeView } from "@/api/gas-ops";
import { gasScreen } from "@/lib/gas-ops/screens";
import { plural } from "@/lib/format";

export function AwaitingTime({ items }: { items: readonly AwaitingTimeView[] }) {
  const fresh = items.some((i) => i.sections.length > 0);
  const actor = useGasActor();
  // Внести время может тот, кому открыт экран «Бригадир»: менеджер и администратор
  const canEnter = gasScreen("brigade").roles.includes(actor.role);
  const [open, setOpen] = useState<boolean | null>(null);
  if (items.length === 0) return null;
  const shown = open ?? fresh;
  return (
    <section
      aria-labelledby="tabel-awaiting"
      className="surface-1 flex flex-col gap-2 px-4 py-2"
      data-testid="tabel-awaiting"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Clock className="size-5 shrink-0 text-text-3" aria-hidden />
        <h2 id="tabel-awaiting" className="min-w-0 flex-1 text-body">
          <span className="text-body-strong">
            Ждём время: {items.length} {plural(items.length, "объект", "объекта", "объектов")}.
          </span>{" "}
          <span className="text-text-3">Строка появится, когда бригадир внесёт время.</span>
        </h2>
        <Button
          variant="quiet"
          size="sm"
          aria-expanded={shown}
          aria-controls="tabel-awaiting-list"
          onClick={() => setOpen(!shown)}
          data-testid="tabel-awaiting-toggle"
        >
          {shown ? "Скрыть" : "Показать"}
        </Button>
      </div>
      {shown ? (
        <div id="tabel-awaiting-list" className="flex flex-col gap-1 pb-1">
          <p className="text-meta text-text-3">
            Бригада назначена, записей за неделю нет. Время вносят в боте MAX или на экране
            «Бригадир», сумму система посчитает по смете.
          </p>
          <ul className="flex flex-col">
            {items.map((item) => (
              <li
                key={item.key}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line py-2 first:border-t-0"
                data-testid="tabel-awaiting-row"
              >
                <div className="min-w-0">
                  <p className="truncate text-body">{item.objectLabel}</p>
                  <p className="text-meta text-text-3">
                    {item.brigadeLabel}
                    {item.sections.length ? `, ${item.sections.join(", ")}` : ", по графику"}
                  </p>
                </div>
                <span className="flex shrink-0 flex-wrap items-center gap-1">
                  <Button asChild variant="quiet" size="sm">
                    <Link to="/gas/objects/$id" params={{ id: item.objectId }}>
                      Открыть объект
                    </Link>
                  </Button>
                  {/* Следующий шаг сразу отсюда (ADR-097): форма бригадира на этой бригаде
                      и объекте, без бота. Запись уйдёт в «Проверку», после «Принять» строка тут */}
                  {canEnter ? (
                    <Button asChild variant="secondary" size="sm">
                      <Link
                        to="/gas/brigade"
                        search={{ brigade: item.brigadeId, object: item.objectId }}
                      >
                        <Plus aria-hidden />
                        Внести время
                      </Link>
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
