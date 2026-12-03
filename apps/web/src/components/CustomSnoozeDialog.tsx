import { useEffect, useRef, useState } from "react";
import { T, useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { create } from "zustand";
import { CalendarIcon, Settings2Icon } from "lucide-react";
import { Button } from "./ui/button";
import { Calendar } from "./ui/calendar";
import { Kbd } from "./ui/kbd";
import { Popover, PopoverTrigger, PopoverPopup } from "./ui/popover";
import { formatShortTimestamp, weekStartsOn } from "../timestampFormat";
import { useNowMinute } from "../hooks/useNowMinute";
import { useClientSettings } from "../hooks/useSettings";
import { useFormattingLocale } from "../i18n/I18nProvider";
import { cn } from "~/lib/utils";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogFooter,
} from "./ui/dialog";

type SnoozeChoice = { readonly snoozedUntil: string };
type Request = { readonly resolve: (choice: SnoozeChoice | null) => void };
const useRequest = create<{ request: Request | null }>(() => ({ request: null }));

export function requestCustomSnooze(): Promise<SnoozeChoice | null> {
  useRequest.getState().request?.resolve(null);
  return new Promise((resolve) => useRequest.setState({ request: { resolve } }));
}

function finish(choice: SnoozeChoice | null) {
  const request = useRequest.getState().request;
  useRequest.setState({ request: null });
  request?.resolve(choice);
}

export function CustomSnoozeDialogHost() {
  const request = useRequest((state) => state.request);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves any pending snooze request promise with null when the dialog host unmounts
  useEffect(() => () => finish(null), []);
  return request ? <CustomSnoozeDialog /> : null;
}

const STEP_MINUTES = 15;
const LAST_MINUTE = 24 * 60 - STEP_MINUTES;
const DAY_STRIP_LENGTH = 7;
const TIME_CHIPS = [9 * 60, 12 * 60, 15 * 60, 18 * 60, 21 * 60] as const;
const AXIS_LABELS = [0, 6 * 60, 12 * 60, 18 * 60, 24 * 60] as const;

function startOfLocalDay(ms: number) {
  const day = new Date(ms);
  day.setHours(0, 0, 0, 0);
  return day;
}

function addDays(day: Date, count: number) {
  const next = new Date(day);
  next.setDate(next.getDate() + count);
  return next;
}

function atMinute(day: Date, minute: number) {
  const at = new Date(day);
  at.setHours(Math.floor(minute / 60), minute % 60, 0, 0);
  return at;
}

function sameDay(left: Date, right: Date) {
  return left.toDateString() === right.toDateString();
}

/** First quarter hour strictly after now on `day`'s clock; past the last slot means none today. */
function firstOpenMinute(now: Date) {
  return Math.ceil((now.getHours() * 60 + now.getMinutes() + 1) / STEP_MINUTES) * STEP_MINUTES;
}

/**
 * Opening choice: an hour out while the day is young, otherwise tomorrow morning. Before 6 AM the
 * night is still "tonight", so 9 AM the same date is the next morning.
 */
function initialChoice(now: Date): { day: Date; minute: number } {
  const today = startOfLocalDay(now.getTime());
  if (now.getHours() < 6) return { day: today, minute: 9 * 60 };
  const inAnHour = firstOpenMinute(new Date(now.getTime() + 3_600_000 - 60_000));
  if (inAnHour <= 21 * 60) return { day: today, minute: inAnHour };
  return { day: addDays(today, 1), minute: 9 * 60 };
}

function relativeLabel(ms: number) {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  }
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days} d` : `${days} d ${hours % 24} h`;
}

function CustomSnoozeDialog() {
  const gt = useGT();
  const locale = useFormattingLocale();
  const navigate = useNavigate();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const nowMinute = useNowMinute();
  // Follows the clock so a dialog left open past midnight stops offering yesterday.
  const now = new Date(Date.parse(`${nowMinute}Z`));
  const today = startOfLocalDay(now.getTime());
  const [initial] = useState(() => initialChoice(new Date()));
  const [day, setDay] = useState(initial.day);
  const [minute, setMinute] = useState(initial.minute);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const sliderRef = useRef<HTMLInputElement>(null);

  const earliestToday = firstOpenMinute(now);
  const minMinute = sameDay(day, today) ? Math.min(earliestToday, LAST_MINUTE + STEP_MINUTES) : 0;
  const wake = atMinute(day, minute);
  const valid = wake.getTime() > now.getTime() && minute <= LAST_MINUTE;
  const formatTime = (at: Date) => formatShortTimestamp(at.toISOString(), timestampFormat, locale);
  const formatHour = (at: Date) =>
    at.toLocaleTimeString(locale, {
      hour: "numeric",
      ...(timestampFormat === "locale" ? {} : { hour12: timestampFormat === "12-hour" }),
    });
  const strip = Array.from({ length: DAY_STRIP_LENGTH }, (_, index) => addDays(today, index));
  const offStrip = !strip.some((candidate) => sameDay(candidate, day));
  const todayFull = earliestToday > LAST_MINUTE;

  const chooseDay = (next: Date) => {
    if (next < today) return;
    setDay(next);
    if (sameDay(next, today) && minute < earliestToday)
      setMinute(Math.min(earliestToday, LAST_MINUTE));
  };
  const chooseMinute = (next: number) => {
    setMinute(Math.max(minMinute, Math.min(LAST_MINUTE, next)));
  };
  const submit = () => {
    // The minute clock can lag by under a minute, so recheck against the real time at submit.
    if (valid && wake.getTime() > new Date().getTime())
      finish({ snoozedUntil: wake.toISOString() });
  };

  // The day strip keeps today, so the slider's past region shades from midnight to the first open slot.
  const pastPercent = (Math.min(minMinute, 24 * 60) / LAST_MINUTE) * 100;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish(null);
      }}
    >
      <DialogPopup className="sm:max-w-md" initialFocus={sliderRef}>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Snooze until</T>
            </DialogTitle>
            <DialogDescription className="sr-only">
              <T>Choose when snoozed threads return to your inbox.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div aria-live="polite" className="flex items-baseline justify-between gap-3">
                <span className="font-semibold text-xl tabular-nums tracking-tight">
                  {wake.toLocaleDateString(locale, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                  })}
                  <span className="text-muted-foreground"> · </span>
                  {formatTime(wake)}
                </span>
                <span className="shrink-0 text-muted-foreground text-sm tabular-nums">
                  {valid
                    ? gt("in {time}", { time: relativeLabel(wake.getTime() - now.getTime()) })
                    : null}
                </span>
              </div>

              <div role="radiogroup" aria-label={gt("Day")} className="grid grid-cols-8 gap-1">
                {strip.map((candidate, index) => {
                  const selected = sameDay(candidate, day);
                  const disabled = index === 0 && todayFull;
                  return (
                    <button
                      key={candidate.toDateString()}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={disabled}
                      onClick={() => chooseDay(candidate)}
                      className={cn(
                        "flex h-12 flex-col items-center justify-center rounded-lg text-xs transition-colors",
                        "hover:bg-accent disabled:pointer-events-none disabled:opacity-40",
                        selected && "bg-primary text-primary-foreground hover:bg-primary",
                      )}
                    >
                      <span className={cn("leading-4", !selected && "text-muted-foreground")}>
                        {index === 0
                          ? gt("Today")
                          : candidate.toLocaleDateString(locale, { weekday: "short" })}
                      </span>
                      <span className="font-semibold text-sm tabular-nums leading-5">
                        {candidate.getDate()}
                      </span>
                    </button>
                  );
                })}
                <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                  <PopoverTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt("Choose snooze date")}
                        className={cn(
                          "flex h-12 flex-col items-center justify-center rounded-lg text-xs transition-colors hover:bg-accent",
                          offStrip && "bg-primary text-primary-foreground hover:bg-primary",
                        )}
                      />
                    }
                  >
                    {offStrip ? (
                      <>
                        <span className="leading-4">
                          {day.toLocaleDateString(locale, { month: "short" })}
                        </span>
                        <span className="font-semibold text-sm tabular-nums leading-5">
                          {day.getDate()}
                        </span>
                      </>
                    ) : (
                      <CalendarIcon className="size-4 text-muted-foreground" />
                    )}
                  </PopoverTrigger>
                  <PopoverPopup align="end" aria-label={gt("Choose snooze date")}>
                    <Calendar
                      mode="single"
                      required
                      selected={day}
                      defaultMonth={day}
                      {...(weekStartsOn === undefined ? {} : { weekStartsOn })}
                      disabled={{ before: todayFull ? addDays(today, 1) : today }}
                      onSelect={(selected) => {
                        chooseDay(startOfLocalDay(selected.getTime()));
                        setCalendarOpen(false);
                        sliderRef.current?.focus();
                      }}
                    />
                  </PopoverPopup>
                </Popover>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="relative flex h-6 items-center">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className="absolute inset-y-0 left-0 bg-primary/35"
                      style={{ width: `${(minute / LAST_MINUTE) * 100}%` }}
                    />
                    <div
                      className="relative h-full bg-foreground/15"
                      style={{ width: `${pastPercent}%` }}
                    />
                  </div>
                  <input
                    ref={sliderRef}
                    type="range"
                    aria-label={gt("Time")}
                    aria-valuetext={formatTime(wake)}
                    min={0}
                    max={LAST_MINUTE}
                    step={STEP_MINUTES}
                    value={minute}
                    onChange={(event) => chooseMinute(Number(event.target.value))}
                    onKeyDown={(event) => {
                      // Up and Down move the day so one hand covers date and time.
                      if (event.key === "Enter") {
                        event.preventDefault();
                        submit();
                      } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                        event.preventDefault();
                        chooseDay(addDays(day, event.key === "ArrowUp" ? 1 : -1));
                      } else if (event.key === "PageUp" || event.key === "PageDown") {
                        event.preventDefault();
                        chooseMinute(minute + (event.key === "PageUp" ? 60 : -60));
                      }
                    }}
                    className={cn(
                      "relative h-6 w-full cursor-pointer appearance-none bg-transparent focus-visible:outline-none",
                      "[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:bg-transparent",
                      "[&::-webkit-slider-thumb]:-mt-[7px] [&::-webkit-slider-thumb]:size-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full",
                      "[&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-background [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow-md",
                      "focus-visible:[&::-webkit-slider-thumb]:border-ring",
                    )}
                  />
                </div>
                <div aria-hidden className="relative h-4 text-2xs text-muted-foreground">
                  {AXIS_LABELS.map((mark) => (
                    <span
                      key={mark}
                      className="absolute -translate-x-1/2 whitespace-nowrap tabular-nums first:translate-x-0 last:-translate-x-full"
                      style={{ left: `${(mark / (24 * 60)) * 100}%` }}
                    >
                      {formatHour(atMinute(today, mark % (24 * 60)))}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {TIME_CHIPS.map((chip) => {
                  const disabled = chip < minMinute;
                  return (
                    <button
                      key={chip}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        chooseMinute(chip);
                        sliderRef.current?.focus();
                      }}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-xs tabular-nums transition-colors hover:bg-accent",
                        "disabled:pointer-events-none disabled:opacity-40",
                        minute === chip && "border-primary bg-primary/10 text-foreground",
                      )}
                    >
                      {formatTime(atMinute(today, chip))}
                    </button>
                  );
                })}
              </div>

              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs">
                <span className="inline-flex items-center gap-1">
                  <Kbd>←</Kbd>
                  <Kbd>→</Kbd>
                  <T>15 min</T>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Kbd>↑</Kbd>
                  <Kbd>↓</Kbd>
                  <T>day</T>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Kbd>↵</Kbd>
                  <T context="verb">Snooze</T>
                </span>
              </p>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost-muted"
              className="sm:mr-auto"
              onClick={() => {
                finish(null);
                void navigate({
                  to: "/settings/threads",
                  hash: "snooze-options",
                });
              }}
            >
              <Settings2Icon />
              <T>Edit snooze options</T>
            </Button>
            <Button type="button" variant="outline" onClick={() => finish(null)}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!valid}>
              <T context="verb">Snooze</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
