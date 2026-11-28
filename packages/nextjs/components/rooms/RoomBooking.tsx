"use client";

import { type SubmitEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { type Hex, isAddressEqual, zeroAddress } from "viem";
import { hardhat } from "viem/chains";
import { useAccount } from "wagmi";
import { useScaffoldReadContract, useScaffoldWriteContract } from "~~/hooks/scaffold-eth";

const contractName = "RoomBooking";
const pageSize = 6;
const rooms = { 1: "А-201", 2: "Б-305", 3: "В-410" } as const;
const localDate = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Yekaterinburg",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const localTime = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Yekaterinburg",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const errorText = {
  "Only coordinator": "Действие доступно только координатору.",
  "Slot already exists": "В этой аудитории уже опубликован слот на этот час.",
  "Outside booking window": "Выберите будущий день в пределах одного года.",
  "Slot occupied": "Слот уже занят.",
  "Time conflict": "У вас уже есть бронь на этот час.",
  "Only holder": "Отменить бронь может только её владелец.",
  "Slot has started": "Время начала уже наступило.",
  "Slot closed": "Слот закрыт.",
} as const;

type Mode = "schedule" | "mine" | "manage";
type Action = "createSlot" | "book" | "cancel" | "closeSlot";
type Status =
  | { state: "waiting"; message: string }
  | { state: "done"; message: string; hash: Hex; block: string }
  | { state: "error"; message: string };
type Slot = { id: bigint; startsAt: bigint; room: number; holder: Hex; closed: boolean };
const doneText: Record<Action, string> = {
  createSlot: "Слот опубликован",
  book: "Бронь подтверждена",
  cancel: "Бронь отменена",
  closeSlot: "Слот закрыт",
};

const navigation = [
  ["/", "Расписание", "schedule"],
  ["/my", "Мои брони", "mine"],
  ["/manage", "Управление", "manage"],
] as const;

export function RoomHeader() {
  return (
    <header className="rb-header">
      <div className="rb-width rb-bar">
        <Link className="rb-brand" href="/">
          Бронь аудиторий
        </Link>
        <ConnectButton accountStatus="address" showBalance={false} chainStatus="icon" />
      </div>
    </header>
  );
}

const formatSlot = (slot: Slot) => {
  const start = new Date(Number(slot.startsAt) * 1000);
  const end = new Date(start.getTime() + 3600000);
  return { day: localDate.format(start), time: localTime.format(start) + "–" + localTime.format(end) };
};

function getError(reason: unknown) {
  const details = reason instanceof Error ? reason.message : "";
  if (/user rejected|user denied|4001/i.test(details)) return "Подпись отменена в кошельке.";
  for (const [key, value] of Object.entries(errorText)) {
    if (details.includes(key)) return value;
  }
  return "Транзакция не подтверждена. Обновите расписание и проверьте сеть.";
}

export function RoomBookingPage({ mode = "schedule" }: { mode?: Mode }) {
  const { address, chainId } = useAccount();
  const [offset, setOffset] = useState(0);
  const [onlyFree, setOnlyFree] = useState(false);
  const [room, setRoom] = useState(1);
  const [date, setDate] = useState("");
  const [hour, setHour] = useState("12");
  const [status, setStatus] = useState<Status>();
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const inProgress = useRef(false);
  const mine = mode === "mine";
  const manage = mode === "manage";
  const local = chainId === hardhat.id;
  const busy = status?.state === "waiting";

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 20000);
    return () => window.clearInterval(timer);
  }, []);

  const owner = useScaffoldReadContract({ contractName, functionName: "getCoordinator" });
  const summary = useScaffoldReadContract({
    contractName,
    functionName: "getSummary",
    watch: true,
    query: { retry: false },
  });
  const publicRows = useScaffoldReadContract({
    contractName,
    functionName: "getSlots",
    args: [BigInt(offset), BigInt(pageSize)],
    watch: true,
    query: { enabled: !mine, retry: false },
  });
  const ownRows = useScaffoldReadContract({
    contractName,
    functionName: "getAccountSlots",
    args: [address, BigInt(offset), BigInt(pageSize)],
    watch: true,
    query: { enabled: mine && !!address, retry: false },
  });
  const { writeContractAsync } = useScaffoldWriteContract({ contractName });
  const coordinator = !!address && !!owner.data && isAddressEqual(address, owner.data);
  const slots = mine ? ownRows.data?.[0] : publicRows.data;
  const total = Number(mine ? (ownRows.data?.[1] ?? 0n) : (summary.data?.[0] ?? 0n));
  const rows = slots?.filter(slot => !onlyFree || (!slot.closed && slot.holder === zeroAddress && slot.startsAt > now));
  const listError = mine ? ownRows.isError : publicRows.isError;

  async function submit(action: Action, value: bigint) {
    if (!address || !local || inProgress.current) return;
    if ((action === "createSlot" || action === "closeSlot") && !coordinator) return;
    inProgress.current = true;
    setStatus({ state: "waiting", message: "Ожидается подпись и подтверждение сети…" });
    try {
      const options = {
        onBlockConfirmation: (receipt: { transactionHash: Hex; blockNumber: bigint }) =>
          setStatus({
            state: "done",
            message: doneText[action],
            hash: receipt.transactionHash,
            block: receipt.blockNumber.toString(),
          }),
      };
      const hash =
        action === "createSlot"
          ? await writeContractAsync({ functionName: "createSlot", args: [room, value] }, options)
          : await writeContractAsync({ functionName: action, args: [value] }, options);
      if (!hash) setStatus({ state: "error", message: "Кошелёк не отправил транзакцию." });
      if (action === "cancel" && mine && rows?.length === 1 && offset > 0) setOffset(offset - pageSize);
      if (mine) void ownRows.refetch();
      else void publicRows.refetch();
      void summary.refetch();
    } catch (reason) {
      setStatus({ state: "error", message: getError(reason) });
    } finally {
      inProgress.current = false;
    }
  }

  function publish(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const timestamp = Date.parse(`${date}T${hour}:00:00+05:00`) / 1000;
    if (!Number.isFinite(timestamp) || timestamp <= now || timestamp > now + 365 * 86400) {
      setStatus({ state: "error", message: "Выберите будущий час в пределах одного года." });
      return;
    }
    void submit("createSlot", BigInt(timestamp));
  }

  function rowView(slot: Slot) {
    const { day, time } = formatSlot(slot);
    const ended = slot.startsAt <= now;
    const occupied = slot.holder !== zeroAddress;
    const own = !!address && occupied && isAddressEqual(slot.holder, address);
    const label = slot.closed
      ? "Закрыт"
      : ended
        ? "Время наступило"
        : own
          ? "Ваша бронь"
          : occupied
            ? "Занят"
            : "Свободен";
    const action = manage ? "closeSlot" : own ? "cancel" : "book";
    const canAct = !ended && !slot.closed && (manage ? coordinator && !occupied : own || !occupied);
    const actionLabel = manage ? "Закрыть" : own ? "Отменить" : "Забронировать";
    return (
      <tr key={slot.id.toString()}>
        <td>№{slot.id.toString()}</td>
        <td>{rooms[slot.room as keyof typeof rooms]}</td>
        <td>
          {day}
          <small>{time}</small>
        </td>
        <td>
          <span className={`rb-status ${!slot.closed && !ended && !occupied ? "rb-free" : ""}`}>{label}</span>
        </td>
        <td className="rb-cell-action">
          {canAct ? (
            <fieldset disabled={!local || !address || busy}>
              <button
                className={`rb-button ${action === "book" ? "rb-primary" : ""}`}
                type="button"
                aria-label={`${actionLabel} слот №${slot.id}`}
                onClick={() => void submit(action, slot.id)}
              >
                {actionLabel}
              </button>
            </fieldset>
          ) : (
            "—"
          )}
        </td>
      </tr>
    );
  }

  return (
    <div className="rb-width rb-content">
      <div className="rb-intro">
        <div>
          <h1>{manage ? "Управление слотами" : mine ? "Мои брони" : "Расписание аудиторий"}</h1>
          <p>
            Локальная сеть Hardhat · 31337 <span aria-hidden="true">/</span> Екатеринбург, UTC+5
          </p>
        </div>
        <dl className="rb-summary">
          <div>
            <dt>Всего слотов</dt>
            <dd>{summary.data?.[0].toString() ?? "—"}</dd>
          </div>
          <div>
            <dt>Записей с бронью</dt>
            <dd>{summary.data?.[1].toString() ?? "—"}</dd>
          </div>
          <div>
            <dt>Закрыто</dt>
            <dd>{summary.data?.[2].toString() ?? "—"}</dd>
          </div>
        </dl>
      </div>

      <nav aria-label="Разделы" className="rb-nav">
        {navigation.map(([url, label, value]) => (
          <Link key={url} href={url} aria-current={mode === value ? "page" : undefined}>
            {label}
          </Link>
        ))}
      </nav>

      {!address && <p className="rb-note">Для записи подключите MetaMask в верхней части страницы.</p>}
      {address && !local && (
        <p className="rb-note" role="alert">
          Для записи переключите MetaMask на Hardhat 31337.
        </p>
      )}
      {manage && (
        <section className="rb-panel" aria-labelledby="publish-title">
          <h2 id="publish-title">Публикация слота</h2>
          {owner.data && (
            <p className="rb-note">
              Координатор <code>{owner.data}</code>
            </p>
          )}
          {!coordinator && <p className="rb-note">Создавать и закрывать свободные слоты может только координатор.</p>}
          {coordinator && (
            <form onSubmit={publish} autoComplete="off">
              <fieldset className="rb-form" disabled={!local || busy}>
                <label>
                  Аудитория
                  <select value={room} onChange={event => setRoom(Number(event.target.value))}>
                    {Object.entries(rooms).map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Дата
                  <input type="date" required value={date} onChange={event => setDate(event.target.value)} />
                </label>
                <label>
                  Начало
                  <select value={hour} onChange={event => setHour(event.target.value)}>
                    {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0")).map(h => (
                      <option key={h} value={h}>
                        {h}:00
                      </option>
                    ))}
                  </select>
                </label>
                <button className="rb-button rb-primary" type="submit">
                  Опубликовать
                </button>
              </fieldset>
            </form>
          )}
        </section>
      )}

      {status && (
        <div className={`rb-message rb-${status.state}`} role={status.state === "error" ? "alert" : "status"}>
          <strong>
            {status.message}
            {status.state === "done" ? ` · блок ${status.block}` : ""}
          </strong>
          {status.state === "done" && <code aria-label="Хеш транзакции">{status.hash}</code>}
        </div>
      )}

      <section className="rb-panel" aria-labelledby="slots-title">
        <div className="rb-panel-heading">
          <h2 id="slots-title">{mine ? "Брони подключённого адреса" : "Слоты"}</h2>
          {!mine && !manage && (
            <label className="rb-filter">
              <input type="checkbox" checked={onlyFree} onChange={event => setOnlyFree(event.target.checked)} /> Только
              свободные на странице
            </label>
          )}
        </div>
        {mine && !address ? (
          <p className="rb-note">Подключите кошелёк, чтобы увидеть свои брони.</p>
        ) : listError ? (
          <p className="rb-note" role="alert">
            Расписание недоступно. Проверьте запуск Hardhat и развёртывание контракта.
          </p>
        ) : !slots ? (
          <p className="rb-note" role="status">
            Загрузка расписания…
          </p>
        ) : !rows?.length ? (
          <p className="rb-note">
            {onlyFree
              ? "На этой странице свободных слотов нет."
              : mine
                ? "У этого адреса пока нет броней."
                : "На этой странице слотов нет."}
          </p>
        ) : (
          <div className="rb-scroll" tabIndex={0} aria-label="Таблица слотов">
            <table className="rb-table">
              <thead>
                <tr>
                  <th scope="col">Слот</th>
                  <th scope="col">Аудитория</th>
                  <th scope="col">Дата и время</th>
                  <th scope="col">Статус</th>
                  <th scope="col">Действие</th>
                </tr>
              </thead>
              <tbody>{rows.map(rowView)}</tbody>
            </table>
          </div>
        )}
        {total > pageSize && (
          <div className="rb-pages" aria-label="Страницы">
            <button className="rb-button" disabled={offset === 0 || busy} onClick={() => setOffset(offset - pageSize)}>
              Назад
            </button>
            <span>
              Страница {1 + Math.floor(offset / pageSize)} из {Math.ceil(total / pageSize)}
            </span>
            <button
              className="rb-button"
              disabled={offset + pageSize >= total || busy}
              onClick={() => setOffset(offset + pageSize)}
            >
              Далее
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
