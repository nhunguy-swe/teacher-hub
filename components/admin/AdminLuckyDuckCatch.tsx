"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useToast } from "@/components/ToastProvider";
import confetti from "canvas-confetti";
import {
  StudentItem,
  DEFAULT_SUBJECTS,
  getRandomItem,
  randomInRange,
} from "@/lib/types";
import { useLuckyDraw } from "@/components/admin/AdminLuckyDrawContext";
import { useLuckySounds, LUCKY_SOUNDS } from "@/lib/useLuckySounds";
import PrivilegeManager from "@/components/admin/PrivilegeManager";

// ===== Cấu hình trò chơi =====
const MAX_DUCKS = 20; // số vịt tối đa hiện trên sân
const CHASE_MS = 8000; // thời gian cô giáo đuổi vịt, khớp với âm thanh
// Ảnh nằm trong /public/images/ (san-choi.png, vit.png, co-giao.png).
// Thiếu ảnh nào sẽ tự dùng nền gradient / emoji thay thế.
const STAGE_BG = "/images/san-choi.png";
const DUCK_IMG = "/images/vit.png";
const TEACHER_IMG = "/images/co-giao.png";
const TEACHER_NAME = "Cô giáo";

// Các mốc tiến độ của lượt bắt (0 → 1 = CHASE_MS)
const ROAM_END = 0.5; // hết giai đoạn "săn" vịt ngẫu nhiên
const TENSION_END = 0.78; // hết giai đoạn "phân vân" giữa vài con
const HOLD_END = 0.86; // hết giai đoạn "chốt", bắt đầu nước rút
const CATCH_REVEAL_MS = 2200; // thời gian "chốt" vịt bị bắt trước khi hiện popup
const PHASE_MSG = [
  "🏃‍♀️ Cô giáo đang săn vịt...",
  "🤔 Cô đang phân vân... vịt nào đây?",
  "👀 Cô đã nhắm trúng rồi!",
  "💨 CHẠY ĐI CÁC VỊT ƠI!",
];

const DuckIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M8 4a4 4 0 018 0v2l3 1-3 1a6 6 0 01-2 4c3 0 6 2 6 5a3 3 0 01-3 3H8a5 5 0 01-5-5c0-3 3-4 5-5z" />
    <circle cx="12" cy="4.5" r="0.5" />
  </svg>
);

interface DuckState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export default function AdminLuckyDuckCatch() {
  const toast = useToast();
  const meta = {
    icon: <DuckIcon />,
    title: "Bắt vịt may mắn",
    desc: "Cô giáo đuổi bắt vịt, vịt nào bị bắt sẽ trả bài",
  };

  const {
    subjectsList,
    setSubjectsList,
    selectedSubject,
    setSelectedSubject,
    renameSubject,
    deleteSubject,
    activeStudents,
    removeStudentFromActive,
    addManualNames,
    fetchDbStudents,
    resetList,
    winnerHistories,
    addWinnerToHistory,
    clearHistoryForSelectedSubject,
    beginDraw,
    endDraw,
    privileges,
  } = useLuckyDraw();

  const { playSpinSound, stopSpinSound, playWinSound } = useLuckySounds({
    spinSrc: LUCKY_SOUNDS.run,
    spinDurationMs: CHASE_MS,
  });

  const [manualNames, setManualNames] = useState("");
  const [customSubjectInput, setCustomSubjectInput] = useState("");
  const [isCustomSubject, setIsCustomSubject] = useState(false);
  const [isEditingSubject, setIsEditingSubject] = useState(false);
  const [editSubjectNameInput, setEditSubjectNameInput] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [chasing, setChasing] = useState(false);
  const [message, setMessage] = useState("🌟 Chào mừng đến với sân bắt vịt!");
  const [caughtId, setCaughtId] = useState<string | null>(null);
  const [duckImgOk, setDuckImgOk] = useState(true);
  const [teacherImgOk, setTeacherImgOk] = useState(true);

  const [winnerPopup, setWinnerPopup] = useState<StudentItem | null>(null);
  const [showPrivilegeScreen, setShowPrivilegeScreen] = useState(false);
  const [activePrivileges, setActivePrivileges] = useState<string[]>([]);
  const [revealedPrivileges, setRevealedPrivileges] = useState<Set<number>>(
    new Set(),
  );
  const [currentPrivilegeWinner, setCurrentPrivilegeWinner] =
    useState<StudentItem | null>(null);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [confirmDeleteSubject, setConfirmDeleteSubject] = useState(false);

  // ===== Vịt trên sân: chỉ lấy tối đa MAX_DUCKS học sinh còn lại =====
  const ducks = useMemo(
    () => activeStudents.slice(0, MAX_DUCKS),
    [activeStudents],
  );

  // Trạng thái chuyển động nằm trong ref, cập nhật thẳng vào DOM (không re-render mỗi frame)
  const ducksRef = useRef<StudentItem[]>(ducks);
  const duckState = useRef<Record<string, DuckState>>({});
  const duckEls = useRef<Record<string, HTMLDivElement | null>>({});
  const duckFlipEls = useRef<Record<string, HTMLDivElement | null>>({});
  const teacherEl = useRef<HTMLDivElement | null>(null);
  const teacherFlipEl = useRef<HTMLDivElement | null>(null);
  const teacher = useRef({ x: 20, y: 57, faceLeft: false });
  const chase = useRef<{
    active: boolean;
    target: StudentItem | null; // vịt sẽ bị bắt (định sẵn, nhưng không lộ)
    focus: StudentItem | null; // vịt cô đang "nhìn" lúc này
    elapsed: number;
    nextSwitch: number;
    pauseUntil: number;
    phase: number;
  }>({
    active: false,
    target: null,
    focus: null,
    elapsed: 0,
    nextSwitch: 0,
    pauseUntil: 0,
    phase: 0,
  });

  const finishRef = useRef<(s: StudentItem) => void>(() => {});
  const caughtRef = useRef<string | null>(null);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (revealTimer.current) clearTimeout(revealTimer.current);
    },
    [],
  );

  useEffect(() => {
    ducksRef.current = ducks;
  }, [ducks]);

  // ===== Vòng lặp hoạt hình =====
  useEffect(() => {
    let raf = 0;
    let last = 0;

    const loop = (t: number) => {
      if (!last) last = t;
      const dt = Math.min((t - last) / 16.667, 3);
      last = t;

      const c = chase.current;
      const progress = c.active ? c.elapsed / CHASE_MS : 0;

      if (c.active && c.target) {
        // --- Đổi giai đoạn + thông báo ---
        const ph =
          progress < ROAM_END
            ? 0
            : progress < TENSION_END
              ? 1
              : progress < HOLD_END
                ? 2
                : 3;
        if (ph !== c.phase) {
          c.phase = ph;
          setMessage(PHASE_MSG[ph]);
        }

        // --- Chọn vịt cô đang nhắm ---
        if (c.phase >= 2) {
          c.focus = c.target; // chốt vịt thật
        } else if (!c.focus || c.elapsed >= c.nextSwitch) {
          const tid = c.target.id;
          const decoys = ducksRef.current.filter(
            (s) => s.id !== tid && s.id !== c.focus?.id,
          );
          let pool: StudentItem[];
          if (c.phase === 1) {
            // phân vân: vịt thật + 2 vịt giả, cô đổi liên tục
            const picks = [...decoys]
              .sort(() => Math.random() - 0.5)
              .slice(0, 2);
            pool = [c.target, ...picks].filter((s) => s.id !== c.focus?.id);
          } else {
            pool = decoys; // săn: chỉ rượt vịt ngẫu nhiên
          }
          const list = pool.length ? pool : [c.target];
          c.focus = list[Math.floor(Math.random() * list.length)];
          c.nextSwitch =
            c.elapsed +
            (c.phase === 1
              ? 450 + Math.random() * 350
              : 1000 + Math.random() * 700);
          if (c.phase === 1) c.pauseUntil = c.elapsed + 300; // khựng lại suy nghĩ
        }
      }

      // --- Vịt ---
      for (const s of ducksRef.current) {
        let d = duckState.current[s.id];
        if (!d) {
          const a = Math.random() * Math.PI * 2;
          d = duckState.current[s.id] = {
            x: 12 + Math.random() * 76,
            y: 30 + Math.random() * 50,
            vx: Math.cos(a),
            vy: Math.sin(a),
          };
        }
        if (caughtRef.current !== s.id && Math.random() < 0.005 * dt) {
          const a = Math.random() * Math.PI * 2;
          d.vx = Math.cos(a);
          d.vy = Math.sin(a);
        }
        const isFocus = c.active && c.focus?.id === s.id;
        let speed = c.active ? 0.22 : 0.16;
        if (c.active) {
          const tdx = d.x - teacher.current.x;
          const tdy = d.y - teacher.current.y;
          const tdist = Math.hypot(tdx, tdy) || 1;
          if (isFocus) {
            // vịt đang bị nhắm bỏ chạy (con nào bị nhắm cũng chạy như nhau)
            if (tdist < 35) {
              d.vx += (tdx / tdist - d.vx) * 0.08 * dt;
              d.vy += (tdy / tdist - d.vy) * 0.08 * dt;
            }
            if (c.phase === 2)
              speed = 0.16; // chưa biết mình bị chọn
            else if (c.phase === 3)
              speed = Math.max(0.1, 0.3 - (progress - HOLD_END) * 0.8);
            else speed = 0.3;
          } else if (tdist < 14) {
            d.vx += (tdx / tdist - d.vx) * 0.1 * dt;
            d.vy += (tdy / tdist - d.vy) * 0.1 * dt;
          }
        }
        if (caughtRef.current === s.id) speed = 0; // vịt bị bắt đứng yên
        d.x += d.vx * speed * dt;
        d.y += d.vy * speed * 0.55 * dt;
        if (d.x < 9 || d.x > 90) d.vx *= -1;
        if (d.y < 28 || d.y > 81) d.vy *= -1;
        d.x = Math.max(9, Math.min(90, d.x));
        d.y = Math.max(28, Math.min(81, d.y));

        const el = duckEls.current[s.id];
        if (el) {
          el.style.left = `${d.x}%`;
          el.style.top = `${d.y}%`;
          const isCaught = caughtRef.current === s.id;
          el.style.zIndex = isCaught ? "300" : String(Math.round(d.y));
          el.style.transform = `translate(-50%,-50%) scale(${(0.65 + d.y / 150) * (isCaught ? 1.4 : 1)})`;
        }
        const flip = duckFlipEls.current[s.id];
        if (flip) flip.style.transform = `scaleX(${d.vx < 0 ? -1 : 1})`;
      }

      // --- Cô giáo ---
      const tp = teacher.current;
      if (c.active && c.target && c.focus) {
        c.elapsed += dt * 16.667;
        const fs = duckState.current[c.focus.id];
        let caught = false;

        if (fs) {
          const dx = fs.x - tp.x;
          const dy = fs.y - tp.y;
          const dist = Math.hypot(dx, dy);
          if (Math.abs(dx) > 0.5) tp.faceLeft = dx < 0;

          if (c.phase === 3) {
            // nước rút
            const stepLen = Math.min(dist, 1.1 * dt);
            if (dist > 0.001) {
              tp.x += (dx / dist) * stepLen;
              tp.y += (dy / dist) * stepLen;
            }
            if (dist < 4) caught = true;
          } else if (c.phase < 2 && c.elapsed >= c.pauseUntil) {
            if (dist < 7) {
              // sắp chạm: vịt giả né được, cô trượt tay rồi đổi con khác
              fs.vx = dx / (dist || 1);
              fs.vy = dy / (dist || 1);
              c.nextSwitch = 0;
              c.pauseUntil = c.elapsed + 300;
            } else {
              tp.x += (dx / dist) * 0.34 * dt;
              tp.y += (dy / dist) * 0.34 * dt;
            }
          }
          // phase 2 (chốt): cô đứng yên nhìn vịt thật
        }

        if (progress > 1.3) {
          // chốt an toàn nếu vì lý do nào đó chưa bắt được
          const td = duckState.current[c.target.id];
          if (td) {
            td.x = tp.x;
            td.y = tp.y;
          }
          caught = true;
        }

        if (caught) {
          const target = c.target;
          c.active = false;
          finishRef.current(target);
        }
      }
      const te = teacherEl.current;
      if (te) {
        te.style.left = `${tp.x}%`;
        te.style.top = `${tp.y}%`;
        te.style.zIndex = String(Math.round(tp.y) + 10);
        te.style.transform = `translate(-50%,-60%)`;
      }
      const tf = teacherFlipEl.current;
      if (tf) tf.style.transform = `scaleX(${tp.faceLeft ? -1 : 1})`;

      raf = requestAnimationFrame(loop);
    };

    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ===== Hiệu ứng pháo hoa =====
  const triggerFireworks = () => {
    const duration = 2.5 * 1000;
    const animationEnd = new Date().getTime() + duration;
    const defaults = {
      startVelocity: 30,
      spread: 360,
      ticks: 60,
      zIndex: 9999,
    };
    const interval: NodeJS.Timeout = setInterval(() => {
      const timeLeft = animationEnd - new Date().getTime();
      if (timeLeft <= 0) return clearInterval(interval);
      const particleCount = 50 * (timeLeft / duration);
      confetti({
        ...defaults,
        particleCount,
        origin: { x: randomInRange(0.1, 0.3), y: Math.random() - 0.2 },
      });
      confetti({
        ...defaults,
        particleCount,
        origin: { x: randomInRange(0.7, 0.9), y: Math.random() - 0.2 },
      });
    }, 250);
  };

  // ===== Bắt đầu / kết thúc lượt bắt vịt =====
  const handleCatch = () => {
    if (ducks.length === 0) return;
    if (!beginDraw()) return;

    const { item: target } = getRandomItem(ducks);
    teacher.current = { x: 20, y: 57, faceLeft: false };
    chase.current = {
      active: true,
      target,
      focus: null,
      elapsed: 0,
      nextSwitch: 0,
      pauseUntil: 0,
      phase: 0,
    };
    setCaughtId(null);
    setChasing(true);
    setMessage(PHASE_MSG[0]);
    playSpinSound();
  };

  const finishCatch = (student: StudentItem) => {
    stopSpinSound();
    setChasing(false);
    setCaughtId(student.id);
    caughtRef.current = student.id;
    setMessage(`🎉 BẮT ĐƯỢC RỒI! ${student.name}!`);
    playWinSound();
    triggerFireworks();

    // Giữ khoảnh khắc "chốt" vịt rồi mới hiện popup và xóa vịt khỏi sân
    revealTimer.current = setTimeout(() => {
      caughtRef.current = null;
      setCaughtId(null);
      setWinnerPopup(student);
      addWinnerToHistory(student, "duck");
      removeStudentFromActive(student.id);
      endDraw();
    }, CATCH_REVEAL_MS);
  };

  useEffect(() => {
    finishRef.current = finishCatch;
  });

  // ===== Môn học =====
  const handleSubjectChange = (newSubject: string) => {
    setSelectedSubject(newSubject);
    setCaughtId(null);
    setMessage("🌟 Sẵn sàng cho lượt mới!");
  };

  const handleSaveEditedSubjectName = () => {
    const ok = renameSubject(selectedSubject, editSubjectNameInput);
    if (!ok) {
      toast.warning("Tên môn học này đã tồn tại trong danh sách!");
      return;
    }
    toast.success("Đã cập nhật tên môn học!");
    setIsEditingSubject(false);
  };

  const handleConfirmClearHistory = () => {
    clearHistoryForSelectedSubject();
    setConfirmClearHistory(false);
    toast.success(`Đã xóa lịch sử trúng thưởng môn "${selectedSubject}"!`);
  };

  const handleConfirmDeleteSubject = () => {
    const subjectName = selectedSubject;
    deleteSubject(subjectName);
    setConfirmDeleteSubject(false);
    toast.success(`Đã xóa môn "${subjectName}"!`);
  };

  // ===== Popup người trúng + đặc quyền =====
  const handleContinue = useCallback(() => {
    if (winnerPopup) {
      setWinnerPopup(null);
      setCaughtId(null);
      setMessage("🌟 Sẵn sàng cho lượt mới!");
    }
  }, [winnerPopup]);

  const closePrivilege = () => {
    setShowPrivilegeScreen(false);
    setCurrentPrivilegeWinner(null);
  };

  const handleOpenPrivilege = (student: StudentItem) => {
    if (privileges.length === 0) {
      toast.warning("Chưa có đặc quyền nào. Hãy thêm ở mục Quản lý đặc quyền!");
      return;
    }
    setCurrentPrivilegeWinner(student);
    setWinnerPopup(null);
    setActivePrivileges(
      [...privileges].sort(() => Math.random() - 0.5).slice(0, 8),
    );
    setRevealedPrivileges(new Set());
    setShowPrivilegeScreen(true);
  };

  const handleSelectPrivilegeCard = (index: number) => {
    if (revealedPrivileges.has(index)) return;
    setRevealedPrivileges((prev) => new Set([...prev, index]));
    playWinSound();
    triggerFireworks();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (winnerPopup) handleContinue();
      else if (showPrivilegeScreen) closePrivilege();
      else if (isFullscreen) setIsFullscreen(false);
      else if (isEditingSubject) setIsEditingSubject(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    isFullscreen,
    winnerPopup,
    showPrivilegeScreen,
    isEditingSubject,
    handleContinue,
  ]);

  // ===== Danh sách tham gia =====
  const handleAddManualNames = () => {
    if (!manualNames.trim()) return;
    const count = manualNames
      .split("\n")
      .map((n) => n.trim())
      .filter(Boolean).length;
    addManualNames(manualNames);
    setManualNames("");
    toast.success(`Đã thêm ${count} tên vào danh sách!`);
  };

  const handleUseDbStudents = () => {
    fetchDbStudents();
    toast.success("Đã đồng bộ danh sách học sinh từ hệ thống!");
  };

  const handleResetList = () => {
    resetList();
    toast.success("Đã đặt lại danh sách tham gia!");
  };

  const historyOfSubject = winnerHistories.filter(
    (h) => h.subject === selectedSubject,
  );
  const remainingCount = activeStudents.length;
  const totalCount = remainingCount + historyOfSubject.length;

  // ===== Sân vịt (dùng chung cho khung nhỏ và toàn màn hình) =====
  const renderStage = (big: boolean) => {
    const duckW = big ? 120 : 62;
    const teacherW = big ? 260 : 130;
    const duckAnim = (id: string) =>
      caughtId === id
        ? "duck-caught 0.22s ease-in-out infinite alternate"
        : `duck-bob ${chasing ? 0.35 : 0.7}s ease-in-out infinite alternate`;
    return (
      <div
        className={`relative isolate w-full overflow-hidden rounded-3xl border-[6px] border-[#b36d26] shadow-2xl ${
          big ? "h-full min-h-100" : "aspect-video"
        }`}
        style={{
          backgroundColor: "#6eaf67",
          backgroundImage: `url(${STAGE_BG}), linear-gradient(to bottom, #bae6fd 0%, #a7f3d0 35%, #4ade80 100%)`,
          backgroundSize: "100% 100%, 100% 100%",
          backgroundPosition: "center",
          backgroundRepeat: "no-repeat",
        }}
      >
        <style>{`
          @keyframes duck-bob { from { transform: translateY(-5px) rotate(-3deg); } to { transform: translateY(5px) rotate(3deg); } }
          @keyframes duck-run { from { transform: translateY(-8px) rotate(-2deg); } to { transform: translateY(4px) rotate(2deg); } }
          @keyframes duck-caught { from { transform: translateY(-4px) rotate(-14deg); } to { transform: translateY(2px) rotate(14deg); } }
        `}</style>

        {ducks.map((s) => {
          const isCaught = caughtId === s.id;
          const dimmed = caughtId !== null && !isCaught;
          return (
            <div
              key={s.id}
              ref={(el) => {
                duckEls.current[s.id] = el;
              }}
              className="absolute left-1/2 top-1/2 pointer-events-none"
              style={{
                width: duckW,
                transformOrigin: "50% 95%",
                filter: "drop-shadow(0 9px 5px rgba(73,50,11,0.35))",
                willChange: "left, top, transform",
                opacity: dimmed ? 0.3 : 1,
                transition: "opacity 0.3s",
              }}
            >
              {isCaught && (
                <>
                  <span
                    className="absolute left-1/2 top-1/2 block aspect-square"
                    style={{ width: "200%", transform: "translate(-50%,-50%)" }}
                  >
                    <span className="absolute inset-0 rounded-full bg-yellow-300/50 blur-md" />
                    <span className="absolute inset-0 rounded-full border-4 border-amber-400 animate-ping" />
                  </span>
                  <span
                    className="absolute left-1/2 z-20"
                    style={{
                      top: big ? -66 : -44,
                      transform: "translateX(-50%)",
                    }}
                  >
                    <span
                      className={`block animate-bounce whitespace-nowrap rounded-full bg-rose-600 font-black text-white shadow-lg border-2 border-white ${
                        big ? "px-4 py-1 text-lg" : "px-2.5 py-0.5 text-[11px]"
                      }`}
                    >
                      🎯 BẮT ĐƯỢC!
                    </span>
                  </span>
                </>
              )}
              <span
                className={`absolute left-1/2 whitespace-nowrap bg-white rounded-full font-black shadow-md z-10 ${
                  big
                    ? "px-3 py-0.5 text-base border-[3px]"
                    : "px-2 py-px text-[10px] border-2"
                } ${
                  isCaught
                    ? "border-amber-400 text-amber-800 ring-4 ring-amber-300 bg-yellow-100"
                    : "border-[#4aa8e2] text-[#144377]"
                }`}
                style={{ top: big ? -14 : -10, transform: "translateX(-50%)" }}
              >
                {s.name}
              </span>
              <div
                ref={(el) => {
                  duckFlipEls.current[s.id] = el;
                }}
              >
                {DUCK_IMG && duckImgOk ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={DUCK_IMG}
                    alt=""
                    draggable={false}
                    onError={() => setDuckImgOk(false)}
                    className="block w-full h-auto"
                    style={{ animation: duckAnim(s.id) }}
                  />
                ) : (
                  <span
                    className="block text-center leading-none"
                    style={{ fontSize: duckW * 0.8, animation: duckAnim(s.id) }}
                  >
                    🦆
                  </span>
                )}
              </div>
            </div>
          );
        })}

        <div
          ref={teacherEl}
          className="absolute pointer-events-none"
          style={{
            left: "20%",
            top: "57%",
            width: teacherW,
            transformOrigin: "50% 95%",
            filter: "drop-shadow(0 12px 6px rgba(89,55,10,0.27))",
            willChange: "left, top, transform",
          }}
        >
          <span
            className={`absolute left-1/2 whitespace-nowrap bg-[#fff9e7] border-[3px] border-[#f2a23a] text-[#88470f] font-black rounded-full z-10 ${
              big ? "px-3 py-1 text-base" : "px-2 py-0.5 text-[10px]"
            }`}
            style={{ top: big ? -26 : -16, transform: "translateX(-50%)" }}
          >
            {TEACHER_NAME}
          </span>
          <div ref={teacherFlipEl}>
            {TEACHER_IMG && teacherImgOk ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={TEACHER_IMG}
                alt="Cô giáo đang chạy bắt vịt"
                draggable={false}
                onError={() => setTeacherImgOk(false)}
                className="block w-full h-auto"
                style={{
                  animation: `duck-run ${chasing ? 0.33 : 0.9}s ease-in-out infinite alternate`,
                }}
              />
            ) : (
              <span
                className="block text-center leading-none"
                style={{
                  fontSize: teacherW * 0.6,
                  animation: `duck-run ${chasing ? 0.33 : 0.9}s ease-in-out infinite alternate`,
                }}
              >
                🏃‍♀️
              </span>
            )}
          </div>
        </div>

        <div
          className="absolute left-1/2 z-50 max-w-[85%] text-center rounded-[20px] border-[3px] border-[#d69237] shadow-xl"
          style={{
            top: "6%",
            transform: "translateX(-50%)",
            background: "rgba(255,245,214,0.93)",
            padding: big ? "10px 22px" : "6px 14px",
          }}
        >
          <p
            className={`font-black text-[#5c310e] m-0 ${big ? "text-lg sm:text-2xl" : "text-xs"}`}
          >
            {message}
          </p>
        </div>

        {!chasing && !caughtId && (
          <div
            className={`absolute right-3 bottom-3 z-40 rounded-2xl font-bold text-[#5c310e] ${
              big ? "px-3 py-2 text-sm" : "px-2.5 py-1.5 text-[10px]"
            }`}
            style={{ background: "rgba(255,249,219,0.85)" }}
          >
            Bấm BẮT ĐẦU để gọi tên học sinh 🎉
          </div>
        )}
      </div>
    );
  };

  const catchButton = (big: boolean) => (
    <button
      onClick={handleCatch}
      disabled={chasing || caughtId !== null || ducks.length === 0}
      className={`w-full max-w-md text-white font-black rounded-2xl transition-all active:scale-95 cursor-pointer disabled:cursor-not-allowed disabled:grayscale disabled:opacity-70 ${
        big ? "py-4 text-2xl shrink-0" : "py-3 text-lg"
      }`}
      style={{
        background: "linear-gradient(#5de725, #0ba728)",
        textShadow: "0 2px rgba(0,0,0,0.2)",
        boxShadow: "0 5px 0 #087a1d, 0 8px 18px rgba(0,0,0,0.2)",
      }}
    >
      {chasing
        ? "Cô đang đuổi..."
        : caughtId
          ? "🎉 Bắt được rồi!"
          : "▶ BẮT ĐẦU"}
    </button>
  );

  const scoreBadge = (
    <div
      className="text-white font-extrabold whitespace-nowrap rounded-2xl px-4 py-2 text-xs sm:text-sm"
      style={{ background: "#92501e", boxShadow: "inset 0 3px #c98a3c" }}
    >
      🏆 Còn {remainingCount} / {totalCount} học sinh
    </div>
  );

  const fullscreenGameContent = (
    <div className="flex flex-col w-full h-full max-w-6xl mx-auto">
      <div
        className="flex items-center justify-between w-full shrink-0 px-4 sm:px-6 py-3 mb-4 rounded-2xl border-b-[6px] border-[#b36d26]"
        style={{ background: "linear-gradient(#ffe4a2, #ffbb57)" }}
      >
        <h2
          className="text-xl sm:text-3xl font-black text-white tracking-wide m-0"
          style={{ textShadow: "3px 3px #a74a0b, -1px -1px #ad5b08" }}
        >
          🦆 {meta.title.toUpperCase()} —{" "}
          <span className="text-[#fff3b0]">{selectedSubject}</span>
        </h2>
        <div className="flex items-center gap-3">
          {scoreBadge}
          <button
            onClick={() => setIsFullscreen(false)}
            className="px-4 py-2 bg-[#92501e] hover:bg-[#7a4118] text-white font-bold text-sm rounded-xl transition-all cursor-pointer"
          >
            ✕ Thu nhỏ
          </button>
        </div>
      </div>

      {ducks.length === 0 ? (
        <div className="flex-1 flex items-center justify-center">
          <p className="text-lg text-slate-300 text-center">
            Chưa còn học sinh nào trong danh sách môn {selectedSubject}.
          </p>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col items-center gap-4">
          <div className="flex-1 min-h-0 w-full">{renderStage(true)}</div>
          {catchButton(true)}
        </div>
      )}
    </div>
  );

  return (
    <>
      {isFullscreen ? (
        <div
          className="fixed inset-0 z-50 p-4 sm:p-8 overflow-hidden flex"
          style={{ background: "#173c36" }}
        >
          {fullscreenGameContent}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white p-6 rounded-3xl shadow-lg shadow-amber-950/5 border border-amber-200 flex flex-col justify-between relative">
            <div>
              <div className="flex flex-col gap-2.5 bg-amber-50/60 border border-amber-200 px-4 py-3 rounded-xl mb-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-amber-800 shrink-0">
                    Chọn môn học:
                  </span>
                  <div className="flex items-center gap-1.5 w-full max-w-70">
                    <select
                      value={isCustomSubject ? "Khác" : selectedSubject}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === "Khác") {
                          setIsCustomSubject(true);
                          setCustomSubjectInput("");
                        } else {
                          setIsCustomSubject(false);
                          handleSubjectChange(val);
                        }
                      }}
                      className="w-full text-xs font-bold text-slate-700 bg-white border border-amber-300 rounded-lg px-3 py-1.5 focus:outline-none focus:border-amber-500 cursor-pointer shadow-2xs truncate"
                    >
                      {subjectsList.map((sub) => (
                        <option key={sub} value={sub}>
                          {sub}
                        </option>
                      ))}
                      <option value="Khác">Khác (Tự nhập)...</option>
                    </select>
                    <button
                      onClick={() => {
                        setEditSubjectNameInput(selectedSubject);
                        setIsEditingSubject(true);
                      }}
                      title="Chỉnh sửa tên môn học này"
                      className="p-1.5 bg-white border border-amber-300 hover:bg-amber-100 text-amber-700 rounded-lg transition-all shrink-0 cursor-pointer shadow-2xs"
                    >
                      <svg
                        className="w-4 h-4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                        />
                      </svg>
                    </button>
                  </div>
                </div>

                {isCustomSubject && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={customSubjectInput}
                      onChange={(e) => setCustomSubjectInput(e.target.value)}
                      placeholder="Nhập tên môn học mới..."
                      className="w-full text-xs bg-white border border-amber-300 rounded-lg px-3 py-1.5 focus:outline-none focus:border-amber-500"
                    />
                    <button
                      onClick={() => {
                        const trimmed = customSubjectInput.trim();
                        if (!trimmed) return;
                        if (!subjectsList.includes(trimmed)) {
                          setSubjectsList((prev) => [...prev, trimmed]);
                        }
                        handleSubjectChange(trimmed);
                        setIsCustomSubject(false);
                        toast.success(`Đã thêm môn "${trimmed}"!`);
                      }}
                      className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg transition-all shrink-0 cursor-pointer"
                    >
                      Áp dụng
                    </button>
                  </div>
                )}
              </div>

              {/* Thanh tiêu đề kiểu gỗ như bản HTML */}
              {/* Thanh tiêu đề kiểu gỗ như bản HTML */}
              <div
                className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border-b-[6px] border-[#b36d26] px-4 py-3"
                style={{ background: "linear-gradient(#ffe4a2, #ffbb57)" }}
              >
                <div className="min-w-48 flex-1">
                  <h2
                    className="m-0 text-xl sm:text-2xl font-black text-white tracking-wide whitespace-nowrap"
                    style={{ textShadow: "2px 3px #a74a0b, -1px -1px #ad5b08" }}
                  >
                    🦆 BẮT VỊT MAY MẮN
                  </h2>
                  <p className="text-[11px] font-semibold text-[#8d5a1f] mt-0.5 m-0">
                    {meta.desc}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {scoreBadge}
                  <button
                    onClick={() => setIsFullscreen(true)}
                    title="Phóng to toàn màn hình cho học sinh xem"
                    className="px-3.5 py-2 text-xs font-bold bg-white/80 text-[#8a4b12] border-2 border-[#bb7a3e] rounded-xl hover:bg-[#92501e] hover:text-white transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <svg
                      width="16"
                      height="16"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2.5"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"
                      />
                    </svg>
                    <span>Phòng học lớn</span>
                  </button>
                </div>
              </div>

              <div
                className="p-4 rounded-3xl border-[3px] border-[#bb7a3e]"
                style={{
                  background: "#fff2d8",
                  boxShadow: "0 5px 0 #b7783e",
                }}
              >
                {ducks.length === 0 ? (
                  <p className="text-xs text-[#8d6540] text-center py-16">
                    Chưa còn học sinh nào trong danh sách môn {selectedSubject}.
                    Hãy bấm &quot;Đặt lại&quot; ở cột phải.
                  </p>
                ) : (
                  <div className="flex flex-col items-center gap-4 w-full">
                    {renderStage(false)}
                    {catchButton(false)}
                    {activeStudents.length > MAX_DUCKS && (
                      <p className="text-[11px] text-[#8d6540] m-0">
                        Sân hiển thị {MAX_DUCKS} vịt, còn{" "}
                        {activeStudents.length - MAX_DUCKS} bạn sẽ ra sân khi có
                        vịt được bắt.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white p-6 rounded-3xl shadow-lg shadow-amber-950/5 border border-amber-200 flex flex-col justify-between space-y-6">
            <div>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-xs font-extrabold text-slate-800">
                    Lịch sử trúng thưởng ({selectedSubject})
                  </h4>
                  <span className="text-[10px] font-bold text-amber-600 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                    {historyOfSubject.length} lượt
                  </span>
                </div>
                <button
                  onClick={() => setConfirmClearHistory(true)}
                  title="Xóa lịch sử"
                  disabled={historyOfSubject.length === 0}
                  className="py-1.5 px-3 text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 rounded-xl hover:bg-rose-600 hover:text-white hover:border-rose-600 transition-all shadow-2xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                  </svg>
                  <span>Xóa</span>
                </button>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 h-95 overflow-y-auto space-y-1.5 scrollbar-none [&::-webkit-scrollbar]:hidden">
                {historyOfSubject.length === 0 ? (
                  <p className="text-[11px] text-slate-400 text-center py-4">
                    Chưa có học sinh nào trúng ở môn này.
                  </p>
                ) : (
                  historyOfSubject.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between bg-white px-3 py-1.5 rounded-lg border border-slate-100 text-xs shadow-2xs"
                    >
                      <span className="font-bold text-slate-700">
                        🎓 {item.studentName}
                      </span>
                      <span className="text-[10px] font-semibold text-slate-400">
                        {item.timestamp}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4">
              <div className="flex items-center justify-between mb-1">
                <h3 className="text-sm font-extrabold text-slate-800">
                  Danh sách tham gia ({selectedSubject})
                </h3>
                {!DEFAULT_SUBJECTS.includes(selectedSubject) && (
                  <button
                    onClick={() => setConfirmDeleteSubject(true)}
                    className="px-2.5 py-1 text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 rounded-lg hover:bg-rose-600 hover:text-white hover:border-rose-600 transition-all shadow-2xs cursor-pointer"
                  >
                    Xóa môn này
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-400 mb-3">
                Còn lại {activeStudents.length} học sinh trong sân vịt môn này.
              </p>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Thêm tên thủ công vào môn này
                  </label>
                  <textarea
                    rows={3}
                    value={manualNames}
                    onChange={(e) => setManualNames(e.target.value)}
                    placeholder="Mỗi tên một dòng"
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-amber-400 resize-none"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <button
                    onClick={handleAddManualNames}
                    className="w-full py-2 text-[11px] font-bold bg-slate-50 text-slate-700 border border-slate-200 rounded-xl hover:bg-slate-200 transition-all shadow-2xs cursor-pointer text-center truncate px-1"
                  >
                    Thêm tên
                  </button>
                  <button
                    onClick={handleUseDbStudents}
                    className="w-full py-2 text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl hover:bg-emerald-600 hover:text-white hover:border-emerald-600 transition-all shadow-2xs cursor-pointer text-center truncate px-1"
                  >
                    Đồng bộ DB
                  </button>
                  <button
                    onClick={handleResetList}
                    className="w-full py-2 text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200 rounded-xl hover:bg-amber-600 hover:text-white hover:border-amber-600 transition-all shadow-2xs cursor-pointer text-center truncate px-1"
                  >
                    Đặt lại
                  </button>
                </div>
              </div>
            </div>
          </div>

          <PrivilegeManager />
        </div>
      )}

      {isEditingSubject && (
        <div
          className="fixed inset-0 z-70 bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setIsEditingSubject(false)}
        >
          <div
            className="bg-white rounded-3xl p-6 max-w-sm w-full shadow-2xl border border-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-extrabold text-slate-900 mb-1">
              Chỉnh sửa tên môn học
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Nhập lại tên đúng nếu trước đó bạn lỡ gõ nhầm.
            </p>
            <input
              type="text"
              value={editSubjectNameInput}
              onChange={(e) => setEditSubjectNameInput(e.target.value)}
              placeholder="Tên môn học mới..."
              className="w-full text-xs bg-slate-50 border border-slate-300 rounded-xl p-3 focus:outline-none focus:border-amber-500 mb-5 font-semibold text-slate-800"
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSaveEditedSubjectName();
              }}
            />
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsEditingSubject(false)}
                className="w-1/2 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all cursor-pointer"
              >
                Hủy
              </button>
              <button
                onClick={handleSaveEditedSubjectName}
                className="w-1/2 py-2.5 bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs rounded-xl shadow-md shadow-amber-500/20 transition-all cursor-pointer"
              >
                Lưu lại
              </button>
            </div>
          </div>
        </div>
      )}

      {winnerPopup && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center p-4 animate-fadeIn"
          style={{ background: "rgba(29,44,50,0.66)" }}
          onClick={handleContinue}
        >
          <div
            className="relative w-full max-w-140 text-center rounded-[30px] border-[7px] border-[#ffb332] p-6 sm:p-8 animate-in fade-in zoom-in-95 duration-200"
            style={{
              background: "linear-gradient(#fffce9, #ffe4a2)",
              boxShadow: "0 12px 50px rgba(0,0,0,0.4)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={handleContinue}
              className="absolute top-3 right-3 z-20 w-9 h-9 rounded-full bg-white/80 text-slate-600 font-bold flex items-center justify-center hover:bg-white transition-all cursor-pointer"
            >
              ✕
            </button>
            <div className="text-4xl">🎊 🦆 🎊</div>
            <h3 className="text-3xl sm:text-5xl font-black text-[#d36a10] my-2">
              VỊT MAY MẮN!
            </h3>
            <div className="text-4xl sm:text-6xl font-black text-[#1682b3] wrap-anywhere">
              {winnerPopup.name}
            </div>
            <p className="text-xs text-[#8d6540] font-semibold mt-3 mb-6">
              Môn học:{" "}
              <span className="font-bold text-[#5c310e]">
                {selectedSubject}
              </span>
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={handleContinue}
                className="min-w-32 px-5 py-3 text-white font-black text-sm rounded-2xl cursor-pointer active:scale-95 transition-all"
                style={{
                  background: "linear-gradient(#5de725, #0ba728)",
                  textShadow: "0 2px rgba(0,0,0,0.2)",
                  boxShadow: "0 4px rgba(0,0,0,0.15)",
                }}
              >
                🦆 Bắt tiếp
              </button>
              <button
                onClick={() => handleOpenPrivilege(winnerPopup)}
                className="min-w-32 px-5 py-3 text-white font-black text-sm rounded-2xl cursor-pointer active:scale-95 transition-all"
                style={{
                  background: "linear-gradient(#ffc748, #ed8d10)",
                  textShadow: "0 2px rgba(0,0,0,0.2)",
                  boxShadow: "0 4px rgba(0,0,0,0.15)",
                }}
              >
                🎁 Đặc quyền
              </button>
            </div>
          </div>
        </div>
      )}

      {showPrivilegeScreen && currentPrivilegeWinner && (
        <div
          className="fixed inset-0 z-70 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-fadeIn"
          onClick={closePrivilege}
        >
          <div
            className="bg-[#0f172a] border border-[#f59e0b]/40 rounded-3xl p-6 max-w-xl w-full relative shadow-2xl flex flex-col items-center text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={closePrivilege}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-[#334155] text-white hover:bg-[#475569] font-bold flex items-center justify-center transition-all cursor-pointer border border-[#64748b]"
            >
              ✕
            </button>
            <span className="text-[10px] font-bold uppercase tracking-widest px-3 py-1 bg-[#f59e0b]/20 text-[#fcd34d] rounded-full border border-[#f59e0b]/50 mb-2">
              Kho báu đặc quyền
            </span>
            <h3 className="text-xl font-black text-white mb-1">
              Học sinh:{" "}
              <span className="text-[#fbbf24]">
                {currentPrivilegeWinner.name}
              </span>
            </h3>
            <p className="text-xs text-[#cbd5e1] mb-6">
              Hãy chọn 1 ô thẻ bí mật bên dưới để khám phá đặc quyền nhận được!
            </p>
            <div className="grid grid-cols-4 gap-3 w-full mb-6">
              {activePrivileges.map((privilegeText, i) => {
                const isRevealed = revealedPrivileges.has(i);
                return (
                  <div
                    key={i}
                    onClick={() => handleSelectPrivilegeCard(i)}
                    className={`aspect-4/5 rounded-3xl relative flex flex-col items-center justify-center p-3 font-bold text-xs shadow-xl transition-all duration-300 cursor-pointer select-none ${
                      isRevealed
                        ? "bg-linear-to-br from-[#fcd34d] to-[#f59e0b] scale-105 ring-2 ring-[#fde68a] shadow-[#f59e0b]/40"
                        : "bg-[#1e293b] hover:bg-[#334155] border border-[#475569] hover:border-[#fbbf24]"
                    }`}
                  >
                    {isRevealed ? (
                      <div className="flex flex-col items-center justify-center text-center">
                        <span className="text-2xl mb-1">✨</span>
                        <span className="text-[11px] font-black text-[#1c1917] leading-tight">
                          {privilegeText}
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center justify-center">
                        <span className="text-3xl font-black text-[#fbbf24] mb-1">
                          ?
                        </span>
                        <span className="text-[10px] text-[#e2e8f0] uppercase tracking-wider">
                          Mở thẻ
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <button
              onClick={closePrivilege}
              className="px-6 py-3 bg-[#f59e0b] hover:bg-[#d97706] text-[#1c1917] font-black text-xs rounded-xl shadow-lg shadow-[#f59e0b]/30 transition-all cursor-pointer"
            >
              Hoàn tất & Đóng
            </button>
          </div>
        </div>
      )}

      {/* POPUP XÁC NHẬN XÓA LỊCH SỬ TRÚNG THƯỞNG */}
      {confirmClearHistory && (
        <div className="fixed inset-0 z-80 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-xl border border-slate-100 w-full max-w-sm p-6 space-y-4 text-center animate-in fade-in zoom-in-95 duration-200">
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto text-xl">
              ⚠️
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-800">
                Xóa lịch sử trúng thưởng?
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Toàn bộ lịch sử trúng thưởng của môn{" "}
                <strong className="text-slate-800">
                  &quot;{selectedSubject}&quot;
                </strong>{" "}
                sẽ bị xóa. Hành động này không thể hoàn tác.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmClearHistory(false)}
                className="flex-1 px-4 py-2 text-xs font-bold bg-slate-100 text-slate-600 rounded-xl hover:bg-slate-200 transition-all cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmClearHistory}
                className="flex-1 px-4 py-2 text-xs font-bold bg-rose-600 text-white rounded-xl hover:bg-rose-700 transition-all shadow-2xs cursor-pointer"
              >
                Xóa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* POPUP XÁC NHẬN XÓA MÔN HỌC */}
      {confirmDeleteSubject && (
        <div className="fixed inset-0 z-80 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-xl border border-slate-100 w-full max-w-sm p-6 space-y-4 text-center animate-in fade-in zoom-in-95 duration-200">
            <div className="w-12 h-12 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto text-xl">
              ⚠️
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-800">
                Xóa môn học này?
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Bạn có chắc muốn xóa môn{" "}
                <strong className="text-slate-800">
                  &quot;{selectedSubject}&quot;
                </strong>{" "}
                không? Danh sách tham gia và lịch sử trúng thưởng của môn này
                cũng sẽ không còn hiển thị. Hành động này không thể hoàn tác.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteSubject(false)}
                className="flex-1 px-4 py-2 text-xs font-bold bg-slate-100 text-slate-600 rounded-xl hover:bg-slate-200 transition-all cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteSubject}
                className="flex-1 px-4 py-2 text-xs font-bold bg-rose-600 text-white rounded-xl hover:bg-rose-700 transition-all shadow-2xs cursor-pointer"
              >
                Xóa
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
