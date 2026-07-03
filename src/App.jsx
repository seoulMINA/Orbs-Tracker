import React, { useState, useEffect, useCallback, useMemo } from "react";
import { Plus, Trash2, ChevronLeft, ChevronRight, ArrowLeft, Circle, X } from "lucide-react";

// ---------- date helpers ----------
const pad = (n) => String(n).padStart(2, "0");
const monthKey = (y, m) => `${y}-${pad(m)}`; // m: 1-12
const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
const todayInfo = () => {
  const d = new Date();
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
};
const prevMonthOf = (y, m) => (m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 });
const nextMonthOf = (y, m) => (m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 });
const monthLabel = (y, m) => `${y}년 ${m}월`;

// ---------- core computation ----------
// entries: { [monthKey]: { [day]: { wasted: number, fixedMet: bool, orbsUsed: bool } } }
// Returns ordered list of month states + a lookup map
function computeAllMonths(entries, uptoY, uptoM) {
  const upto = monthKey(uptoY, uptoM);
  const monthKeys = Object.keys(entries).filter((k) => k <= upto);
  monthKeys.push(upto);
  const uniqueSorted = Array.from(new Set(monthKeys)).sort();

  const results = {}; // monthKey -> { startingCommon, common, yellow, debt, dayLogs: {day: {...}} }
  let carryStartingCommon = 4;

  for (const mk of uniqueSorted) {
    const monthEntries = entries[mk] || {};
    const dayNums = Object.keys(monthEntries)
      .map(Number)
      .sort((a, b) => a - b);

    let common = carryStartingCommon;
    let yellow = 0;
    let debt = 0;
    let streak = 0;
    const dayLogs = {};

    const consumeOrb = () => {
      if (common > 0) {
        common -= 1;
        return "common";
      } else if (yellow > 0) {
        yellow -= 1;
        return "yellow";
      } else {
        debt += 1;
        return "debt";
      }
    };

    const gainYellow = () => {
      yellow += 1;
      if (debt > 0) {
        debt -= 1;
        yellow -= 1;
        return "yellow_absorbed_debt";
      }
      return "yellow";
    };

    for (const day of dayNums) {
      const e = monthEntries[day];
      const log = { events: [] };

      if (e.orbsUsed) {
        const src = consumeOrb();
        log.events.push(`orbs 사용 → ${src === "common" ? "common" : src === "yellow" ? "yellow" : "debt 발생"} -1`);
        streak = 0;
      } else {
        let deducted = false;
        if (typeof e.wasted === "number" && e.wasted > 30) {
          const src = consumeOrb();
          log.events.push(`낭비시간 초과 → ${src === "common" ? "common" : src === "yellow" ? "yellow" : "debt 발생"} -1`);
          deducted = true;
        }
        if (!e.fixedMet) {
          const src = consumeOrb();
          log.events.push(`고정근무 미충족 → ${src === "common" ? "common" : src === "yellow" ? "yellow" : "debt 발생"} -1`);
          deducted = true;
        }
        const isGoodDay =
          typeof e.wasted === "number" && e.wasted < 30 && e.fixedMet === true;
        if (isGoodDay) {
          streak += 1;
          if (streak >= 7) {
            const r = gainYellow();
            log.events.push(
              r === "yellow_absorbed_debt"
                ? "7일 연속 달성 → yellow +1 (즉시 debt 상환에 사용됨)"
                : "7일 연속 달성 → yellow +1"
            );
            streak = 0;
          }
        } else if (!deducted) {
          // neutral day (e.g. wasted exactly 30, or fixedMet true but wasted>=30 already handled)
          // any day that isn't a full "good day" breaks the streak
          streak = 0;
        } else {
          streak = 0;
        }
      }
      dayLogs[day] = log;
    }

    results[mk] = {
      startingCommon: carryStartingCommon,
      common,
      yellow,
      debt,
      dayLogs,
      streakAtEnd: streak,
    };

    carryStartingCommon = 4 - Math.min(debt, 2);
  }

  return { results, currentMonthKey: upto };
}

// ---------- storage ----------
// 이 스탠드얼론 빌드에서는 Claude 아티팩트 전용 API(window.storage) 대신
// 브라우저 localStorage를 사용합니다. 즉, 데이터는 "이 브라우저 + 이 기기"에만 저장되며
// 팀원과 자동으로 공유되지 않습니다. 팀원과 데이터를 맞추려면 아래 내보내기/가져오기(JSON)
// 기능으로 파일을 주고받거나, 실제 백엔드(Supabase 등)를 연결하세요.
const STORAGE_KEY = "orbs-tracker-data";

async function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    // key not found or error - use default
  }
  return { members: [], entries: {} };
}

async function saveData(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (e) {
    console.error("저장 실패", e);
  }
}

// ---------- UI atoms ----------
function OrbBadge({ type, value }) {
  const cfg = {
    common: { label: "Common", color: "#7dd3fc", glow: "rgba(125,211,252,0.35)" },
    yellow: { label: "Yellow", color: "#fbbf24", glow: "rgba(251,191,36,0.35)" },
    debt: { label: "Debt", color: "#f87171", glow: "rgba(248,113,113,0.35)" },
  }[type];
  return (
    <div className="flex items-center gap-2">
      <div
        className="w-3 h-3 rounded-full flex-shrink-0"
        style={{ backgroundColor: cfg.color, boxShadow: `0 0 8px 2px ${cfg.glow}` }}
      />
      <span className="text-sm text-neutral-300">{cfg.label}</span>
      <span className="text-sm font-semibold tabular-nums" style={{ color: cfg.color }}>
        {value}
      </span>
    </div>
  );
}

export default function OrbsTracker() {
  const [data, setData] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState({ page: "main" }); // {page:'main'} | {page:'member', id, y, m}
  const [newMemberName, setNewMemberName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(null); // memberId to confirm delete

  useEffect(() => {
    loadData().then((d) => {
      setData(d);
      setLoaded(true);
    });
  }, []);

  const persist = useCallback((next) => {
    setData(next);
    saveData(next);
  }, []);

  if (!loaded || !data) {
    return (
      <div className="min-h-screen bg-[#0b0e14] flex items-center justify-center">
        <div className="text-neutral-400 text-sm animate-pulse">불러오는 중…</div>
      </div>
    );
  }

  const { y: ty, m: tm } = todayInfo();

  const exportData = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `orbs-tracker-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importData = (file) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const parsed = JSON.parse(e.target.result);
        if (!parsed.members || !parsed.entries) throw new Error("형식 오류");
        persist(parsed);
      } catch (err) {
        alert("파일을 읽을 수 없습니다. 올바른 백업 파일인지 확인해주세요.");
      }
    };
    reader.readAsText(file);
  };

  const addMember = () => {
    const name = newMemberName.trim();
    if (!name) return;
    const id = `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const next = {
      ...data,
      members: [...data.members, { id, name }],
    };
    persist(next);
    setNewMemberName("");
  };

  const deleteMember = (id) => {
    const next = {
      ...data,
      members: data.members.filter((m) => m.id !== id),
      entries: Object.fromEntries(Object.entries(data.entries).filter(([k]) => k !== id)),
    };
    persist(next);
    setConfirmDelete(null);
  };

  const updateDayEntry = (memberId, mk, day, patch) => {
    const memberEntries = data.entries[memberId] || {};
    const monthEntries = memberEntries[mk] || {};
    const existing = monthEntries[day] || { wasted: undefined, fixedMet: false, orbsUsed: false };
    const updated = { ...existing, ...patch };
    const nextMonthEntries = { ...monthEntries, [day]: updated };
    const nextMemberEntries = { ...memberEntries, [mk]: nextMonthEntries };
    const next = {
      ...data,
      entries: { ...data.entries, [memberId]: nextMemberEntries },
    };
    persist(next);
  };

  const clearDayEntry = (memberId, mk, day) => {
    const memberEntries = data.entries[memberId] || {};
    const monthEntries = { ...(memberEntries[mk] || {}) };
    delete monthEntries[day];
    const nextMemberEntries = { ...memberEntries, [mk]: monthEntries };
    const next = {
      ...data,
      entries: { ...data.entries, [memberId]: nextMemberEntries },
    };
    persist(next);
  };

  if (view.page === "member") {
    return (
      <MemberPage
        member={data.members.find((m) => m.id === view.id)}
        entries={data.entries[view.id] || {}}
        y={view.y}
        m={view.m}
        todayY={ty}
        todayM={tm}
        onBack={() => setView({ page: "main" })}
        onNavMonth={(dir) => {
          const { y, m } = dir === "prev" ? prevMonthOf(view.y, view.m) : nextMonthOf(view.y, view.m);
          setView({ ...view, y, m });
        }}
        onUpdateDay={(day, patch) => updateDayEntry(view.id, monthKey(view.y, view.m), day, patch)}
        onClearDay={(day) => clearDayEntry(view.id, monthKey(view.y, view.m), day)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0e14] text-neutral-100 font-sans">
      <div className="max-w-4xl mx-auto px-6 py-10">
        <header className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
            <Circle className="w-5 h-5 text-sky-300" strokeWidth={2.5} />
            Orbs 트래커
          </h1>
          <p className="text-neutral-500 text-sm mt-1">
            {monthLabel(ty, tm)} 기준 · 멤버를 눌러 일별 기록을 입력하세요
          </p>
        </header>

        <div className="rounded-xl border border-neutral-800 overflow-hidden mb-6">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-neutral-900/60 text-neutral-400 text-left">
                <th className="px-4 py-3 font-medium">멤버</th>
                <th className="px-4 py-3 font-medium">이번 달</th>
                <th className="px-4 py-3 font-medium">Common</th>
                <th className="px-4 py-3 font-medium">Yellow</th>
                <th className="px-4 py-3 font-medium">Debt</th>
                <th className="px-4 py-3 font-medium w-10"></th>
              </tr>
            </thead>
            <tbody>
              {data.members.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-neutral-600">
                    아직 멤버가 없습니다. 아래에서 추가해주세요.
                  </td>
                </tr>
              )}
              {data.members.map((member) => {
                const memberEntries = data.entries[member.id] || {};
                const { results, currentMonthKey } = computeAllMonths(memberEntries, ty, tm);
                const state = results[currentMonthKey];
                return (
                  <tr
                    key={member.id}
                    className="border-t border-neutral-800 hover:bg-neutral-900/40 cursor-pointer transition-colors group"
                    onClick={() => setView({ page: "member", id: member.id, y: ty, m: tm })}
                  >
                    <td className="px-4 py-3 font-medium">{member.name}</td>
                    <td className="px-4 py-3 text-neutral-400">{monthLabel(ty, tm)}</td>
                    <td className="px-4 py-3">
                      <OrbBadge type="common" value={state.common} />
                    </td>
                    <td className="px-4 py-3">
                      <OrbBadge type="yellow" value={state.yellow} />
                    </td>
                    <td className="px-4 py-3">
                      <OrbBadge type="debt" value={state.debt} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDelete(member.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 text-neutral-600 hover:text-red-400 transition-opacity"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex gap-2">
          <input
            value={newMemberName}
            onChange={(e) => setNewMemberName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addMember()}
            placeholder="새 멤버 이름"
            className="flex-1 bg-neutral-900 border border-neutral-800 rounded-lg px-3 py-2 text-sm outline-none focus:border-sky-500/60 placeholder:text-neutral-600"
          />
          <button
            onClick={addMember}
            className="flex items-center gap-1.5 bg-sky-500/10 border border-sky-500/30 text-sky-300 hover:bg-sky-500/20 rounded-lg px-4 py-2 text-sm font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            추가
          </button>
        </div>

        <div className="flex items-center gap-3 mt-4 text-xs">
          <button
            onClick={exportData}
            className="text-neutral-400 hover:text-neutral-200 underline underline-offset-2"
          >
            데이터 내보내기 (JSON)
          </button>
          <label className="text-neutral-400 hover:text-neutral-200 underline underline-offset-2 cursor-pointer">
            데이터 가져오기 (JSON)
            <input
              type="file"
              accept="application/json"
              onChange={(e) => e.target.files[0] && importData(e.target.files[0])}
              className="hidden"
            />
          </label>
        </div>

        <div className="mt-10 border-t border-neutral-800 pt-5 text-xs text-neutral-600 leading-relaxed">
          <p className="mb-2 text-amber-500/80">
            ⚠ 이 데이터는 이 브라우저(기기)에만 저장됩니다. 팀원과 데이터를 맞추려면 "데이터 내보내기"로 파일을 받아 팀원이 "데이터 가져오기"로 불러오면 됩니다.
          </p>
          <p className="mb-1 font-medium text-neutral-500">규칙 요약</p>
          <p>· orbs 사용 체크 시 다른 입력은 무시되고 orb 1개만 소모됩니다.</p>
          <p>· 낭비시간 30분 초과 / 고정근무 미충족 각각 orb 1개씩 소모됩니다 (최대 -2).</p>
          <p>· 낭비 &lt;30분 + 고정근무 충족 + orbs 미사용이 7일 연속되면 yellow orb +1.</p>
          <p>· 소모 순서: common → yellow → (둘 다 없으면) debt 생성. yellow 획득 시 debt가 있으면 즉시 상환됩니다.</p>
          <p>· 매달 common은 4개로 초기화(이월 없음)되며, 미상환 debt만큼 차감(최대 -2)됩니다.</p>
        </div>
      </div>

      {confirmDelete && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center px-6" onClick={() => setConfirmDelete(null)}>
          <div
            className="bg-neutral-900 border border-neutral-800 rounded-xl p-5 max-w-sm w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-sm text-neutral-200 mb-4">
              <span className="font-semibold">
                {data.members.find((m) => m.id === confirmDelete)?.name}
              </span>
              님을 삭제하시겠습니까? 모든 기록이 함께 삭제됩니다.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmDelete(null)}
                className="px-3 py-1.5 text-sm rounded-lg border border-neutral-700 text-neutral-300 hover:bg-neutral-800"
              >
                취소
              </button>
              <button
                onClick={() => deleteMember(confirmDelete)}
                className="px-3 py-1.5 text-sm rounded-lg bg-red-500/20 border border-red-500/40 text-red-300 hover:bg-red-500/30"
              >
                삭제
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MemberPage({ member, entries, y, m, todayY, todayM, onBack, onNavMonth, onUpdateDay, onClearDay }) {
  const { results } = useMemo(() => computeAllMonths(entries, y, m), [entries, y, m]);
  const mk = monthKey(y, m);
  const state = results[mk];
  const nDays = daysInMonth(y, m);
  const isCurrentMonth = y === todayY && m === todayM;
  const monthEntries = entries[mk] || {};

  if (!member) {
    return (
      <div className="min-h-screen bg-[#0b0e14] text-neutral-100 flex items-center justify-center">
        <button onClick={onBack} className="text-sky-300 text-sm">← 메인으로</button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0e14] text-neutral-100 font-sans">
      <div className="max-w-4xl mx-auto px-6 py-10">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-neutral-500 hover:text-neutral-300 text-sm mb-6 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          메인으로
        </button>

        <div className="flex items-start justify-between mb-6 flex-wrap gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{member.name}</h1>
            <div className="flex items-center gap-2 mt-2 text-neutral-500 text-sm">
              <button onClick={() => onNavMonth("prev")} className="hover:text-neutral-200">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="w-24 text-center font-medium text-neutral-300">{monthLabel(y, m)}</span>
              <button onClick={() => onNavMonth("next")} className="hover:text-neutral-200">
                <ChevronRight className="w-4 h-4" />
              </button>
              {isCurrentMonth && <span className="text-xs text-sky-400 ml-1">(이번 달)</span>}
            </div>
          </div>
          <div className="flex gap-5 bg-neutral-900/60 border border-neutral-800 rounded-lg px-4 py-3">
            <OrbBadge type="common" value={state.common} />
            <OrbBadge type="yellow" value={state.yellow} />
            <OrbBadge type="debt" value={state.debt} />
          </div>
        </div>

        <p className="text-xs text-neutral-600 mb-4">
          이 달 시작 common: {state.startingCommon}개
          {state.startingCommon < 4 && (
            <span className="text-red-400"> (전월 미상환 debt로 인해 차감됨)</span>
          )}
        </p>

        <div className="rounded-xl border border-neutral-800 overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-neutral-900/60 text-neutral-400 text-left">
                <th className="px-3 py-2.5 font-medium w-14">일</th>
                <th className="px-3 py-2.5 font-medium">낭비 시간(분)</th>
                <th className="px-3 py-2.5 font-medium">고정 근무 충족</th>
                <th className="px-3 py-2.5 font-medium">orbs 사용</th>
                <th className="px-3 py-2.5 font-medium">결과</th>
                <th className="px-3 py-2.5 font-medium w-10"></th>
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: nDays }, (_, i) => i + 1).map((day) => {
                const e = monthEntries[day];
                const log = state.dayLogs[day];
                const hasEntry = !!e;
                const orbsUsed = e?.orbsUsed || false;
                return (
                  <tr key={day} className="border-t border-neutral-800/70">
                    <td className="px-3 py-2 text-neutral-500 tabular-nums">{day}</td>
                    <td className="px-3 py-2">
                      <input
                        type="number"
                        min={0}
                        disabled={orbsUsed}
                        value={e?.wasted ?? ""}
                        onChange={(ev) => {
                          const val = ev.target.value;
                          onUpdateDay(day, { wasted: val === "" ? undefined : Number(val) });
                        }}
                        placeholder="분"
                        className="w-20 bg-neutral-900 border border-neutral-800 rounded-md px-2 py-1 text-sm outline-none focus:border-sky-500/60 disabled:opacity-30 disabled:cursor-not-allowed tabular-nums"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        disabled={orbsUsed}
                        checked={e?.fixedMet || false}
                        onChange={(ev) => onUpdateDay(day, { fixedMet: ev.target.checked })}
                        className="w-4 h-4 accent-sky-500 disabled:opacity-30"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={orbsUsed}
                        onChange={(ev) => onUpdateDay(day, { orbsUsed: ev.target.checked })}
                        className="w-4 h-4 accent-amber-500"
                      />
                    </td>
                    <td className="px-3 py-2 text-xs text-neutral-500 max-w-[220px]">
                      {hasEntry && log?.events.length > 0 ? (
                        <span className={log.events.some((ev) => ev.includes("debt")) ? "text-red-400" : log.events.some((ev) => ev.includes("yellow")) ? "text-amber-400" : "text-neutral-400"}>
                          {log.events.join(" · ")}
                        </span>
                      ) : hasEntry ? (
                        <span className="text-neutral-700">변화 없음</span>
                      ) : (
                        <span className="text-neutral-800">미입력</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {hasEntry && (
                        <button
                          onClick={() => onClearDay(day)}
                          title="이 날짜 기록 삭제"
                          className="text-neutral-700 hover:text-red-400 transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="text-xs text-neutral-700 mt-4">
          잘못 입력한 날짜는 우측의 × 버튼으로 지운 뒤 다시 입력할 수 있습니다. 모든 값은 자동 저장되며, 지우면 계산에서 즉시 제외됩니다.
        </p>
      </div>
    </div>
  );
}
