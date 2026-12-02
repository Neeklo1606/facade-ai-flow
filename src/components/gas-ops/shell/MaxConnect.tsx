/**
 * «Бот MAX» в «Ещё» / «Профиле» (обратная связь 02.12): человек сам подключает свой MAX.
 * Кнопка берёт одноразовую ссылку на бота с кодом, MAX открывает бота, бот узнаёт человека.
 * Только рабочий контур с токеном на сервере: в демо и без токена блока нет (правило 3).
 */
import { useEffect, useState } from "react";
import { Bot, Check, Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { workingContour } from "@/lib/cabinet";
import { issueMaxLink, readMaxLink, type MaxLinkState } from "@/api/gas-connections";
import { useGasActor } from "@/api/gas-ops";

export function MaxConnect() {
  const actor = useGasActor();
  const [state, setState] = useState<MaxLinkState | null>(null);
  const [link, setLink] = useState<{ url: string; code: string; hours: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!workingContour) return;
    let live = true;
    void readMaxLink().then((next) => live && setState(next));
    return () => {
      live = false;
    };
  }, []);

  if (!workingContour || !state || state.kind === "off" || state.kind === "failed") return null;

  const issue = async () => {
    setBusy(true);
    setError(null);
    const result = await issueMaxLink();
    setBusy(false);
    if (!result.ok) return setError(result.reason);
    setLink({ url: result.link, code: result.code, hours: result.hours });
  };

  const forForeman = actor.role === "foreman";
  return (
    <section
      aria-labelledby="max-connect"
      className="surface-1 flex flex-col gap-3 p-4"
      data-testid="max-connect"
    >
      <div className="flex items-start gap-3">
        <Bot className="mt-0.5 size-5 shrink-0 text-text-3" aria-hidden />
        <div className="min-w-0">
          <h2 id="max-connect" className="text-body-strong">
            Бот MAX
          </h2>
          <p className="text-meta text-text-3">
            {forForeman
              ? "Вносите время бригады в MAX: бот ведёт по шагам, запись приходит сюда на проверку."
              : "Бот пришлёт в MAX записи бригадиров, которые ждут вашей проверки."}
          </p>
        </div>
      </div>

      {state.kind === "linked" && !link ? (
        <p className="flex items-center gap-2 text-body" data-testid="max-connect-linked">
          <Check className="size-5 text-ok" aria-hidden />
          MAX подключён
        </p>
      ) : null}

      {link ? (
        <div className="flex flex-col gap-2" data-testid="max-connect-link">
          <p className="text-meta text-text-2">
            Откройте ссылку на телефоне с MAX и нажмите «Начать». Ссылка одноразовая, действует{" "}
            {link.hours} ч. Код: <span className="tnum text-text">{link.code}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="primary" size="field">
              <a href={link.url} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden />
                Открыть бота в MAX
              </a>
            </Button>
            <Button
              variant="secondary"
              size="field"
              onClick={() => void navigator.clipboard?.writeText(link.url).catch(() => undefined)}
            >
              <Copy aria-hidden />
              Скопировать ссылку
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button
            variant={state.kind === "linked" ? "secondary" : "primary"}
            size="field"
            loading={busy}
            loadingText="Готовлю ссылку..."
            onClick={() => void issue()}
            data-testid="max-connect-issue"
          >
            {state.kind === "linked" ? "Подключить заново" : "Подключить MAX"}
          </Button>
        </div>
      )}

      {error ? (
        <p role="alert" className="text-meta text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
