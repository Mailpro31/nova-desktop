import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays } from "@/components/icons/iconsax";
import { open } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Card, Field, Row } from "@/components/ui/Menu";
import { useTimetableStore } from "@/stores/timetableStore";
import { courseAt, type CourseEvent } from "@/lib/timetable";

const ERROR_CODES = [
  "invalid_link",
  "unreachable",
  "unreadable",
  "not_calendar",
  "too_large",
  "keyring",
  "storage",
] as const;

/** Le cours en cours, sinon le prochain : de quoi vérifier d'un coup d'œil. */
function currentOrNext(
  events: readonly CourseEvent[],
  now: number,
): { course: CourseEvent; current: boolean } | null {
  const current = courseAt(events, now);
  if (current) return { course: current, current: true };
  const next = events.find((event) => event.start > now);
  return next ? { course: next, current: false } : null;
}

/**
 * Relier son emploi du temps : un lien d'abonnement (relu toutes les six
 * heures) ou un fichier `.ics`. Nova range ensuite chaque dictée sous le cours
 * pendant lequel elle a été faite. Le lien et le calendrier restent sur le
 * poste.
 */
export const TimetableRow: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { status, events, busy, error, loaded, load, connect, importFile } =
    useTimetableStore();
  const disconnect = useTimetableStore((state) => state.disconnect);
  const [link, setLink] = useState("");
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);

  const errorText = (code: string | null): string | null => {
    if (!code) return null;
    return (ERROR_CODES as readonly string[]).includes(code)
      ? t(`organization.timetable.errors.${code}`)
      : t("organization.timetable.errors.storage");
  };

  const when = (seconds: number, withDay: boolean) =>
    new Intl.DateTimeFormat(i18n.language, {
      ...(withDay ? { weekday: "long", day: "numeric", month: "long" } : {}),
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(seconds * 1000));

  const upcoming = useMemo(
    () => currentOrNext(events, Math.floor(Date.now() / 1000)),
    [events],
  );

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!link.trim()) return;
    if (await connect(link.trim())) {
      setLink("");
      setOpened(false);
      toast.success(t("organization.timetable.connected"));
    }
  };

  const handleImport = async () => {
    const path = await open({
      multiple: false,
      directory: false,
      filters: [
        { name: t("organization.timetable.fileFilter"), extensions: ["ics"] },
      ],
    });
    if (typeof path !== "string") return;
    if (await importFile(path)) {
      setOpened(false);
      toast.success(t("organization.timetable.imported"));
    }
  };

  const source = status?.source ?? null;

  const course = upcoming
    ? `${upcoming.course.summary} · ${when(upcoming.course.start, !upcoming.current)}`
    : t("organization.timetable.noCourse");
  const courseLabel = t(
    upcoming?.current
      ? "organization.timetable.current"
      : "organization.timetable.next",
  );

  return (
    <>
      <Row
        media={
          <CalendarDays
            size={20}
            aria-hidden="true"
            className="mx-[3px] shrink-0"
          />
        }
        title={t("organization.timetable.title")}
        hint={
          source && upcoming
            ? `${courseLabel} : ${course}`
            : t("organization.timetable.description")
        }
        value={t(
          source
            ? "organization.timetable.linked"
            : "organization.timetable.connect",
        )}
        onClick={() => setOpened(true)}
      />
      <Dialog
        open={opened}
        title={t(
          source
            ? "organization.timetable.title"
            : "organization.timetable.dialogTitle",
        )}
        description={
          source ? undefined : t("organization.timetable.dialogIntro")
        }
        closeLabel={t("common.close")}
        onOpenChange={setOpened}
        footer={
          source === null ? (
            <>
              <Button
                variant="secondary"
                onClick={() => void handleImport()}
                disabled={busy}
              >
                {t("organization.timetable.importFile")}
              </Button>
              <Button
                type="submit"
                form="timetable-form"
                disabled={!link.trim() || busy}
              >
                {t("organization.timetable.connect")}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="danger-ghost"
                onClick={() => void disconnect()}
                disabled={busy}
              >
                {t("organization.timetable.remove")}
              </Button>
              <Button
                variant="secondary"
                onClick={() =>
                  void (source === "link" ? load(true) : handleImport())
                }
                disabled={busy}
              >
                {t(
                  source === "link"
                    ? "organization.timetable.refresh"
                    : "organization.timetable.importOther",
                )}
              </Button>
            </>
          )
        }
      >
        <div className="space-y-3">
          {source === null ? (
            <form id="timetable-form" onSubmit={handleConnect}>
              <Field label={t("organization.timetable.linkLabel")}>
                <Input
                  type="url"
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  placeholder="webcal://…"
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
              <p className="mt-2 text-[13px] leading-relaxed text-text-secondary">
                {t("organization.timetable.linkHelp")}
              </p>
            </form>
          ) : (
            <Card>
              <Row
                title={t(
                  source === "link"
                    ? "organization.timetable.fromLink"
                    : "organization.timetable.fromFile",
                )}
                hint={
                  status?.updated_at
                    ? t("organization.timetable.updated", {
                        when: when(status.updated_at, true),
                      })
                    : undefined
                }
              />
              <Row title={courseLabel} hint={course} />
            </Card>
          )}
          {error && (
            <p role="alert" className="text-sm leading-relaxed text-danger">
              {errorText(error)}
            </p>
          )}
          <p className="text-[13px] leading-relaxed text-text-secondary">
            {t("organization.timetable.privacy")}
          </p>
        </div>
      </Dialog>
    </>
  );
};
