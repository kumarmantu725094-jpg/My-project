(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const STORAGE = {
    history: "elite-examination-history-v1",
    bank: "elite-examination-bank-v1",
    active: "elite-examination-active-v1",
    theme: "elite-examination-theme-v1"
  };
  const demoQuestions = [
    { topic: "Indian Polity", type: "single_mcq", difficulty: "moderate", prompt: "Which part of the Constitution of India contains the Directive Principles of State Policy?", options: ["Part III", "Part IV", "Part IVA", "Part V"], answerId: "b", explanation: "The Directive Principles of State Policy are set out in Part IV (Articles 36–51).", sourceReference: "Constitution of India, Part IV" },
    { topic: "Modern History", type: "single_mcq", difficulty: "hard", prompt: "The Permanent Settlement of Bengal was introduced in 1793 under which Governor-General?", options: ["Warren Hastings", "Lord Cornwallis", "Lord Wellesley", "Lord Dalhousie"], answerId: "b", explanation: "Lord Cornwallis introduced the Permanent Settlement in Bengal in 1793.", sourceReference: "NCERT, Modern India" },
    { topic: "Geography", type: "statement_based", difficulty: "hard", prompt: "Consider the following statements about the Indian monsoon:\n1. The southwest monsoon normally reaches Kerala first.\n2. The Arabian Sea branch brings rainfall to the western coast.\nWhich of the statements given above is/are correct?", options: ["1 only", "2 only", "Both 1 and 2", "Neither 1 nor 2"], answerId: "c", explanation: "The southwest monsoon typically reaches Kerala in early June, and its Arabian Sea branch gives heavy rainfall along the west coast.", sourceReference: "NCERT, India: Physical Environment" },
    { topic: "General Science", type: "single_mcq", difficulty: "moderate", prompt: "Which cell organelle is primarily responsible for ATP production during aerobic respiration?", options: ["Ribosome", "Mitochondrion", "Lysosome", "Golgi apparatus"], answerId: "b", explanation: "Mitochondria are the principal site of aerobic respiration and oxidative phosphorylation in eukaryotic cells.", sourceReference: "NCERT, Biology" },
    { topic: "Economy", type: "single_mcq", difficulty: "very_hard", prompt: "If the Reserve Bank of India increases the repo rate, which immediate outcome is most likely, all else being equal?", options: ["Borrowing costs for banks rise", "Banks receive cheaper short-term funds", "The statutory liquidity ratio automatically falls", "The fiscal deficit immediately declines"], answerId: "a", explanation: "The repo rate is the rate at which the RBI lends short-term funds to banks against eligible securities. A higher rate raises this borrowing cost.", sourceReference: "Reserve Bank of India, Monetary Policy" }
  ].map((question) => ({ ...question, options: question.options.map((text, index) => ({ id: String.fromCharCode(97 + index), text })) }));

  const state = {
    files: [],
    serviceAvailable: false,
    questions: [],
    answers: {},
    marked: {},
    current: 0,
    secondsLeft: 0,
    timer: null,
    demo: false,
    config: {},
    charts: {},
    lastResult: null
  };
  const views = ["setup-view", "exam-view", "result-view", "dashboard-view", "bank-view"];

  function readStorage(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch (error) {
      console.error(`Could not read ${key} from local storage`, error);
      return fallback;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      console.error(`Could not save ${key} to local storage`, error);
      toast("Your browser could not save this data. Check available device storage.");
      return false;
    }
  }

  function toast(message) {
    const item = document.createElement("div");
    item.className = "toast";
    item.textContent = message;
    $("toast-region").append(item);
    window.setTimeout(() => item.remove(), 4500);
  }

  function showView(id) {
    views.forEach((viewId) => {
      const view = $(viewId);
      const active = viewId === id;
      view.classList.toggle("active", active);
      view.hidden = !active;
    });
    document.querySelectorAll(".nav-link").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === id || (id === "result-view" && button.dataset.view === "setup-view"));
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function escapeText(value) {
    return String(value ?? "");
  }

  function configFromForm() {
    const countField = $("question-count");
    const count = countField.value === "custom" ? Number($("custom-count").value) : Number(countField.value);
    return {
      mode: $("exam-mode").value,
      language: $("question-language").value,
      count: Math.min(100, Math.max(1, count || 1)),
      minutes: Math.min(300, Math.max(1, Number($("duration-minutes").value) || 1)),
      difficulty: $("difficulty").value,
      subject: $("subject-input").value.trim(),
      topic: $("topic-input").value.trim(),
      types: [...document.querySelectorAll("#type-grid input:checked")].map((input) => input.value),
      negativeMarking: $("negative-marking").checked,
      negativeValue: Math.min(5, Math.max(0, Number($("negative-value").value) || 0)),
      shuffleQuestions: $("randomize-questions").checked,
      shuffleOptions: $("randomize-options").checked
    };
  }

  function updateGenerateButton() {
    $("generate-quiz").disabled = !state.files.length || !state.serviceAvailable || state.files.some((file) => !file.text);
  }

  async function checkService() {
    const pill = $("provider-pill");
    const message = $("system-status-text");
    try {
      const response = await fetch("/api/health", { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`AI service returned HTTP ${response.status}`);
      const status = await response.json();
      state.serviceAvailable = status.available !== false;
      pill.classList.toggle("online", state.serviceAvailable);
      pill.classList.toggle("offline", !state.serviceAvailable);
      pill.querySelector("span").textContent = state.serviceAvailable ? "AI ready" : "AI unavailable";
      message.textContent = state.serviceAvailable
        ? "AI service is ready. Upload study PDFs to generate a source-grounded test."
        : "AI generation is unavailable. You can still explore the clearly labelled demo quiz.";
    } catch {
      state.serviceAvailable = false;
      pill.classList.add("offline");
      pill.querySelector("span").textContent = "AI unavailable";
      message.textContent = "No AI service is configured at /api/health. Demo mode is available; real test generation needs a backend.";
    }
    updateGenerateButton();
  }

  function formatBytes(bytes) {
    return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  async function extractPdf(file) {
    if (!window.pdfjsLib) throw new Error("PDF reader did not load. Check your connection and try again.");
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const buffer = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
    const pages = [];
    let textChars = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items.map((item) => item.str || "").join(" ").trim();
      pages.push({ page, text });
      textChars += text.length;
    }
    if (textChars < Math.max(60, pdf.numPages * 15)) {
      if (!window.Tesseract) throw new Error("This PDF appears to be scanned, but OCR did not load. Check your connection and try again.");
      const worker = await window.Tesseract.createWorker("eng");
      try {
        for (const entry of pages) {
          if (entry.text.length > 30) continue;
          const viewport = entry.page.getViewport({ scale: 1.4 });
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await entry.page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
          const result = await worker.recognize(canvas);
          entry.text = result.data.text.trim();
          canvas.width = 0;
          canvas.height = 0;
        }
      } finally {
        await worker.terminate();
      }
    }
    const text = pages.map((entry, index) => `[Page ${index + 1}]\n${entry.text}`).join("\n\n").slice(0, 180000);
    if (!text.trim()) throw new Error("No readable text was found in this PDF.");
    return text;
  }

  function renderFiles() {
    const list = $("file-list");
    list.replaceChildren();
    state.files.forEach((file, index) => {
      const row = document.createElement("div");
      row.className = "file-row";
      const name = document.createElement("span");
      name.textContent = file.name;
      const status = document.createElement("small");
      status.textContent = file.error || (file.loading ? "Reading…" : `${formatBytes(file.size)} · ready`);
      const preview = document.createElement("button");
      preview.type = "button";
      preview.textContent = "Preview";
      preview.setAttribute("aria-label", `Preview ${file.name}`);
      preview.disabled = !file.url;
      preview.addEventListener("click", () => {
        $("preview-title").textContent = file.name;
        $("preview-frame").src = file.url;
        $("preview-dialog").showModal();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Remove ${file.name}`);
      remove.addEventListener("click", () => {
        if (file.url) URL.revokeObjectURL(file.url);
        state.files.splice(index, 1);
        renderFiles();
        updateGenerateButton();
      });
      row.append(name, status, preview, remove);
      list.append(row);
    });
  }

  async function addFiles(fileList) {
    const incoming = [...fileList];
    if (state.files.length + incoming.length > 20) {
      toast("You can upload up to 20 PDF files.");
      return;
    }
    for (const file of incoming) {
      if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
        toast(`${file.name}: choose a PDF file.`);
        continue;
      }
      if (file.size > 50 * 1024 * 1024) {
        toast(`${file.name}: files must be 50 MB or smaller.`);
        continue;
      }
      const entry = { name: file.name, size: file.size, file, url: URL.createObjectURL(file), loading: true, text: "" };
      state.files.push(entry);
      renderFiles();
      try {
        entry.text = await extractPdf(file);
      } catch (error) {
        entry.error = error.message || "Could not read this PDF.";
        toast(`${file.name}: ${entry.error}`);
      } finally {
        entry.loading = false;
        renderFiles();
        updateGenerateButton();
      }
    }
  }

  function normaliseQuestions(payload, config) {
    const raw = Array.isArray(payload) ? payload : payload?.questions;
    if (!Array.isArray(raw) || !raw.length) throw new Error("The AI service returned no questions.");
    const normalized = raw.map((question, index) => {
      const originalOptions = question.options;
      if (!Array.isArray(originalOptions) || originalOptions.length < 2 || originalOptions.length > 6) {
        throw new Error(`Question ${index + 1} must have between 2 and 6 answer options.`);
      }
      const options = originalOptions.map((option, optionIndex) => typeof option === "string"
        ? { id: String.fromCharCode(97 + optionIndex), text: option }
        : { id: String(option.id ?? String.fromCharCode(97 + optionIndex)), text: String(option.text ?? "") });
      if (options.some((option) => !option.text.trim()) || new Set(options.map((option) => option.id)).size !== options.length) {
        throw new Error(`Question ${index + 1} has invalid or duplicate options.`);
      }
      const answer = question.answerId ?? question.correctAnswer ?? question.answer;
      const answerId = typeof answer === "number" ? options[answer]?.id : String(answer ?? "");
      if (!options.some((option) => option.id === answerId)) throw new Error(`Question ${index + 1} has an invalid answer key.`);
      const prompt = String(question.prompt ?? question.question ?? "").trim();
      if (!prompt) throw new Error(`Question ${index + 1} has no question text.`);
      return {
        id: String(question.id ?? `question-${index + 1}`),
        topic: String(question.topic ?? config.topic ?? config.subject ?? "General"),
        type: String(question.type ?? "single_mcq"),
        difficulty: String(question.difficulty ?? "hard").toLowerCase(),
        prompt,
        options,
        answerId,
        explanation: String(question.explanation ?? "No explanation was provided."),
        sourceReference: String(question.sourceReference ?? question.source ?? "No source reference provided.")
      };
    });
    if (normalized.length !== config.count) throw new Error(`The AI service returned ${normalized.length} questions; ${config.count} were requested.`);
    return normalized;
  }

  function shuffle(items) {
    for (let index = items.length - 1; index > 0; index -= 1) {
      const other = Math.floor(Math.random() * (index + 1));
      [items[index], items[other]] = [items[other], items[index]];
    }
    return items;
  }

  function beginTest(questions, config, demo = false) {
    if (!questions.length) {
      toast("There are no questions to start.");
      return;
    }
    const usedIds = new Set();
    state.questions = questions.map((question, index) => {
      let id = String(question.id ?? `question-${index + 1}`);
      if (usedIds.has(id)) id = `${id}-${index + 1}`;
      usedIds.add(id);
      return { ...question, id, options: config.shuffleOptions ? shuffle([...question.options]) : [...question.options] };
    });
    if (config.shuffleQuestions) shuffle(state.questions);
    state.answers = {};
    state.marked = {};
    state.current = 0;
    state.config = { ...config };
    state.secondsLeft = config.minutes * 60;
    state.demo = demo;
    $("demo-badge").hidden = !demo;
    $("exam-mode-label").textContent = config.mode === "cds" ? "UPSC CDS" : config.mode === "combined" ? "COMBINED SSC + CDS" : "SSC CGL TIER II";
    showView("exam-view");
    renderQuestion();
    persistActive();
    startTimer();
  }

  function persistActive() {
    if (!state.questions.length) return;
    writeStorage(STORAGE.active, {
      questions: state.questions, answers: state.answers, marked: state.marked,
      current: state.current, secondsLeft: state.secondsLeft, demo: state.demo, config: state.config
    });
  }

  function resumeActive(saved) {
    if (!saved?.questions?.length) return;
    state.questions = saved.questions;
    state.answers = saved.answers || {};
    state.marked = saved.marked || {};
    state.current = Math.min(saved.current || 0, state.questions.length - 1);
    state.secondsLeft = Math.max(0, saved.secondsLeft || 0);
    state.demo = Boolean(saved.demo);
    state.config = saved.config || { minutes: 1, negativeMarking: true, negativeValue: .25 };
    $("demo-badge").hidden = !state.demo;
    showView("exam-view");
    renderQuestion();
    startTimer();
  }

  function renderQuestion() {
    const question = state.questions[state.current];
    if (!question) return;
    const total = state.questions.length;
    $("question-number").textContent = `Question ${state.current + 1}`;
    $("question-type-tag").textContent = question.type.replaceAll("_", " ");
    $("question-difficulty-tag").textContent = question.difficulty.toUpperCase().replaceAll("_", " ");
    $("question-topic").textContent = question.topic;
    $("question-prompt").textContent = question.prompt;
    $("answer-instruction").textContent = "Select one answer.";
    $("previous-question").disabled = state.current === 0;
    $("save-next").innerHTML = state.current === total - 1 ? "Save response" : "Save &amp; next <span aria-hidden=\"true\">→</span>";
    $("mark-review").innerHTML = `${state.marked[question.id] ? "★" : "☆"} <span>${state.marked[question.id] ? "Marked for review" : "Mark for review"}</span>`;
    const answers = $("answer-list");
    answers.replaceChildren();
    question.options.forEach((option, index) => {
      const label = document.createElement("label");
      label.className = `answer-option${state.answers[question.id] === option.id ? " selected" : ""}`;
      const input = document.createElement("input");
      input.type = "radio";
      input.name = `answer-${question.id}`;
      input.value = option.id;
      input.checked = state.answers[question.id] === option.id;
      input.addEventListener("change", () => {
        state.answers[question.id] = option.id;
        answers.querySelectorAll(".answer-option").forEach((item) => {
          item.classList.toggle("selected", item.querySelector("input").checked);
        });
        const answered = Object.keys(state.answers).length;
        $("exam-answered-label").textContent = `${answered} answered`;
        $("palette-answered").textContent = String(answered);
        $("palette-unanswered").textContent = String(total - answered);
        const paletteItem = $("question-palette").children[state.current];
        paletteItem?.classList.add("answered");
        if (paletteItem) paletteItem.setAttribute("aria-label", `Question ${state.current + 1}, answered${state.marked[question.id] ? ", marked for review" : ""}`);
        persistActive();
      });
      const text = document.createElement("span");
      text.textContent = `${String.fromCharCode(65 + index)}. ${option.text}`;
      label.append(input, text);
      answers.append(label);
    });
    $("exam-progress-label").textContent = `Question ${state.current + 1} of ${total}`;
    $("exam-progress-bar").style.width = `${((state.current + 1) / total) * 100}%`;
    const answered = Object.keys(state.answers).length;
    $("exam-answered-label").textContent = `${answered} answered`;
    $("palette-answered").textContent = String(answered);
    $("palette-unanswered").textContent = String(total - answered);
    $("palette-count").textContent = `${state.current + 1} / ${total}`;
    const palette = $("question-palette");
    palette.replaceChildren();
    state.questions.forEach((item, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `palette-item${index === state.current ? " current" : ""}${state.answers[item.id] ? " answered" : ""}${state.marked[item.id] ? " review" : ""}`;
      button.textContent = String(index + 1);
      button.setAttribute("aria-label", `Question ${index + 1}${state.answers[item.id] ? ", answered" : ", unanswered"}${state.marked[item.id] ? ", marked for review" : ""}`);
      button.addEventListener("click", () => {
        state.current = index;
        renderQuestion();
        persistActive();
      });
      palette.append(button);
    });
  }

  function startTimer() {
    if (state.timer) clearInterval(state.timer);
    updateTimer();
    if (state.secondsLeft <= 0) {
      submitTest();
      return;
    }
    state.timer = window.setInterval(() => {
      state.secondsLeft -= 1;
      updateTimer();
      if (state.secondsLeft <= 0) submitTest();
      else if (state.secondsLeft % 15 === 0) persistActive();
    }, 1000);
  }

  function updateTimer() {
    const seconds = Math.max(0, state.secondsLeft);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const remainder = seconds % 60;
    $("timer-label").textContent = [hours, minutes, remainder].map((part) => String(part).padStart(2, "0")).join(":");
    $("exam-timer").classList.toggle("warning", seconds < 300);
  }

  function requestSubmit() {
    const unanswered = state.questions.length - Object.keys(state.answers).length;
    $("submit-summary").textContent = unanswered ? `${unanswered} question${unanswered === 1 ? " is" : "s are"} unanswered. Submit anyway?` : "You have answered every question. Submit and view your analysis?";
    $("submit-dialog").showModal();
  }

  function scoreQuestions(questions, answers, config) {
    let correct = 0;
    let incorrect = 0;
    let unanswered = 0;
    let score = 0;
    const reviewed = questions.map((question) => {
      const selected = answers[question.id] ?? null;
      const result = selected === null ? "unanswered" : selected === question.answerId ? "correct" : "incorrect";
      if (result === "correct") { correct += 1; score += 1; }
      else if (result === "incorrect") { incorrect += 1; score -= config.negativeMarking ? config.negativeValue : 0; }
      else unanswered += 1;
      return { ...question, selected, result };
    });
    const maxScore = questions.length;
    return { correct, incorrect, unanswered, score: Math.max(0, score), maxScore, reviewed };
  }

  function submitTest() {
    if (!state.questions.length) return;
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    $("submit-dialog").close();
    const totals = scoreQuestions(state.questions, state.answers, state.config);
    const result = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      date: new Date().toISOString(),
      mode: state.config.mode,
      subject: state.config.subject || "All subjects",
      demo: state.demo,
      durationSeconds: Math.max(0, state.config.minutes * 60 - state.secondsLeft),
      ...totals
    };
    state.lastResult = result;
    if (!state.demo) {
      const history = readStorage(STORAGE.history, []);
      writeStorage(STORAGE.history, [result, ...history].slice(0, 100));
    }
    writeStorage(STORAGE.active, null);
    $("result-demo-badge").hidden = !state.demo;
    renderResults(result);
    showView("result-view");
  }

  function addText(parent, tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.textContent = escapeText(value);
    parent.append(node);
    return node;
  }

  function renderScoreCards(parent, data) {
    parent.replaceChildren();
    const percent = data.maxScore ? Math.round((data.score / data.maxScore) * 100) : 0;
    [
      ["Final score", `${data.score.toFixed(2)} / ${data.maxScore}`, `${percent}% of maximum marks`],
      ["Correct", data.correct, "Answers matched the key"],
      ["Incorrect", data.incorrect, "Negative marking applied if enabled"],
      ["Unanswered", data.unanswered, "Questions left blank"]
    ].forEach(([label, value, note]) => {
      const card = document.createElement("div");
      card.className = "score-card";
      addText(card, "span", "", label);
      addText(card, "strong", "", value);
      addText(card, "small", "", note);
      parent.append(card);
    });
  }

  function drawChart(id, config, fallbackId, fallbackText) {
    const canvas = $(id);
    const fallback = $(fallbackId);
    if (state.charts[id]) {
      state.charts[id].destroy();
      delete state.charts[id];
    }
    if (!window.Chart || !canvas) {
      fallback.hidden = false;
      fallback.textContent = fallbackText;
      return;
    }
    fallback.hidden = true;
    state.charts[id] = new window.Chart(canvas, config);
  }

  function chartOptions() {
    return { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom", labels: { boxWidth: 10, usePointStyle: true, font: { size: 10 } } } } };
  }

  function renderResults(result) {
    renderScoreCards($("score-grid"), result);
    $("result-subtitle").textContent = `${result.demo ? "Demo sample" : result.mode.toUpperCase()} · ${new Date(result.date).toLocaleString()}`;
    drawChart("result-chart", {
      type: "doughnut",
      data: { labels: ["Correct", "Incorrect", "Unanswered"], datasets: [{ data: [result.correct, result.incorrect, result.unanswered], backgroundColor: ["#45a880", "#d56c6c", "#dfe4ec"], borderWidth: 0 }] },
      options: { ...chartOptions(), cutout: "68%" }
    }, "result-chart-fallback", `Correct ${result.correct} · Incorrect ${result.incorrect} · Unanswered ${result.unanswered}`);
    const topics = new Map();
    result.reviewed.forEach((question) => {
      const group = topics.get(question.topic) || { correct: 0, total: 0 };
      group.total += 1;
      if (question.result === "correct") group.correct += 1;
      topics.set(question.topic, group);
    });
    const breakdown = $("topic-breakdown");
    breakdown.replaceChildren();
    topics.forEach((group, topic) => {
      const row = document.createElement("div");
      row.className = "topic-row";
      addText(row, "span", "", topic);
      const track = document.createElement("div");
      track.className = "topic-track";
      const fill = document.createElement("span");
      fill.style.width = `${Math.round(group.correct / group.total * 100)}%`;
      track.append(fill);
      row.append(track);
      addText(row, "strong", "", `${Math.round(group.correct / group.total * 100)}%`);
      breakdown.append(row);
    });
    renderReviewList(result);
    $("review-filter").value = "all";
  }

  function renderReviewList(result) {
    const filter = $("review-filter").value;
    const list = $("review-list");
    list.replaceChildren();
    result.reviewed.filter((question) => filter === "all" || question.result === filter || (filter === "unattempted" && question.result === "unanswered")).forEach((question, index) => {
      const card = document.createElement("article");
      card.className = "review-card";
      const head = document.createElement("div");
      head.className = "review-card-head";
      addText(head, "strong", "", `Question ${index + 1} · ${question.result}`);
      addText(head, "span", "", `${question.topic} · ${question.difficulty}`);
      card.append(head);
      addText(card, "p", "review-prompt", question.prompt);
      const options = document.createElement("div");
      options.className = "review-options";
      question.options.forEach((option, optionIndex) => {
        const className = option.id === question.answerId ? "review-option correct" : option.id === question.selected ? "review-option chosen-wrong" : "review-option";
        const suffix = option.id === question.answerId ? " · Correct answer" : option.id === question.selected ? " · Your answer" : "";
        addText(options, "div", className, `${String.fromCharCode(65 + optionIndex)}. ${option.text}${suffix}`);
      });
      card.append(options);
      addText(card, "p", "explanation", `Explanation: ${question.explanation} Source: ${question.sourceReference}`);
      const actions = document.createElement("div");
      actions.className = "review-actions";
      const bookmark = document.createElement("button");
      bookmark.type = "button";
      bookmark.className = "button button-secondary";
      bookmark.textContent = "Bookmark question";
      bookmark.addEventListener("click", () => toggleBookmark(question));
      actions.append(bookmark);
      card.append(actions);
      list.append(card);
    });
    if (!list.childElementCount) addText(list, "p", "", "No questions match this filter.");
  }

  function toggleBookmark(question) {
    const bank = readStorage(STORAGE.bank, []);
    const exists = bank.some((entry) => entry.id === question.id);
    const updated = exists ? bank.filter((entry) => entry.id !== question.id) : [...bank, question];
    writeStorage(STORAGE.bank, updated);
    renderBank();
    toast(exists ? "Removed from your question bank." : "Added to your question bank.");
  }

  function renderBank() {
    const bank = readStorage(STORAGE.bank, []);
    $("bank-count").textContent = String(bank.length);
    $("bank-description").textContent = bank.length ? `${bank.length} bookmarked question${bank.length === 1 ? "" : "s"}.` : "No bookmarked questions yet.";
    $("bank-revision").disabled = !bank.length;
    $("export-bank").disabled = !bank.length;
    const list = $("bank-list");
    list.replaceChildren();
    bank.forEach((question) => {
      const card = document.createElement("article");
      card.className = "bank-card";
      addText(card, "strong", "", question.topic);
      addText(card, "p", "", question.prompt);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "button button-secondary";
      remove.textContent = "Remove bookmark";
      remove.addEventListener("click", () => {
        writeStorage(STORAGE.bank, readStorage(STORAGE.bank, []).filter((entry) => entry.id !== question.id));
        renderBank();
      });
      card.append(remove);
      list.append(card);
    });
  }

  function renderDashboard() {
    const history = readStorage(STORAGE.history, []);
    const stats = $("dashboard-stats");
    stats.replaceChildren();
    const average = history.length ? Math.round(history.reduce((sum, item) => sum + item.score / Math.max(1, item.maxScore), 0) / history.length * 100) : 0;
    const totals = history.reduce((sum, item) => ({ correct: sum.correct + item.correct, questions: sum.questions + item.maxScore }), { correct: 0, questions: 0 });
    const overallAccuracy = totals.questions ? Math.round(totals.correct / totals.questions * 100) : 0;
    [
      ["Saved tests", history.length, "Completed non-demo attempts"],
      ["Average score", `${average}%`, "Across saved attempts"],
      ["Questions reviewed", totals.questions, "Across all saved attempts"],
      ["Overall accuracy", `${overallAccuracy}%`, "Correct answers / questions"]
    ].forEach(([label, value, note]) => {
      const card = document.createElement("div");
      card.className = "score-card";
      addText(card, "span", "", label);
      addText(card, "strong", "", value);
      addText(card, "small", "", note);
      stats.append(card);
    });
    const rows = $("history-list");
    rows.replaceChildren();
    history.slice(0, 10).forEach((item) => {
      const row = document.createElement("div");
      row.className = "history-row";
      addText(row, "strong", "", item.mode.toUpperCase());
      addText(row, "span", "", new Date(item.date).toLocaleDateString());
      addText(row, "span", "", `${item.score.toFixed(2)} / ${item.maxScore}`);
      addText(row, "span", "", `${Math.round(item.score / item.maxScore * 100)}%`);
      rows.append(row);
    });
    if (!history.length) addText(rows, "p", "", "Your completed non-demo tests will appear here.");
    const scores = history.slice().reverse();
    drawChart("history-chart", {
      type: "line",
      data: { labels: scores.map((item) => new Date(item.date).toLocaleDateString()), datasets: [{ label: "Score %", data: scores.map((item) => Math.round(item.score / item.maxScore * 100)), borderColor: "#4b78d1", backgroundColor: "#4b78d122", fill: true, tension: .3 }] },
      options: { ...chartOptions(), scales: { y: { min: 0, max: 100 } } }
    }, "history-chart-fallback", history.length ? "Chart library unavailable." : "Complete a test to see your score history.");
    const aggregates = { topic: new Map(), subject: new Map(), difficulty: new Map() };
    history.forEach((attempt) => (attempt.reviewed || []).forEach((question) => {
      const pairs = [
        ["topic", question.topic || "General"],
        ["subject", attempt.subject || "All subjects"],
        ["difficulty", question.difficulty || "Unknown"]
      ];
      pairs.forEach(([kind, label]) => {
        const group = aggregates[kind].get(label) || { correct: 0, total: 0 };
        group.total += 1;
        if (question.result === "correct") group.correct += 1;
        aggregates[kind].set(label, group);
      });
    }));
    const drawAccuracy = (canvasId, fallbackId, kind, color, emptyMessage) => {
      const groups = [...aggregates[kind]].sort((left, right) => left[1].correct / left[1].total - right[1].correct / right[1].total).slice(0, 10);
      drawChart(canvasId, {
        type: "bar",
        data: { labels: groups.map(([label]) => label), datasets: [{ label: "Accuracy %", data: groups.map(([, group]) => Math.round(group.correct / group.total * 100)), backgroundColor: color, borderRadius: 5 }] },
        options: { ...chartOptions(), indexAxis: kind === "topic" ? "y" : "x", scales: { x: { min: kind === "topic" ? undefined : 0, max: kind === "topic" ? undefined : 100 }, y: { min: kind === "topic" ? 0 : undefined, max: kind === "topic" ? 100 : undefined } } }
      }, fallbackId, groups.length ? "Chart library unavailable." : emptyMessage);
    };
    drawAccuracy("weakness-chart", "weakness-chart-fallback", "topic", "#d9a442", "Complete a test to see topic accuracy.");
    drawAccuracy("subject-chart", "subject-chart-fallback", "subject", "#5a8bd7", "Complete a test to see subject accuracy.");
    drawAccuracy("difficulty-chart", "difficulty-chart-fallback", "difficulty", "#55a584", "Complete a test to see difficulty accuracy.");
    $("improvement-report").textContent = history.length ? `Your average score is ${average}%. Review incorrect answers and bookmark topics that need more practice.` : "Complete a test to unlock topic and time-management insights.";
  }

  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function generateWithAI() {
    const config = configFromForm();
    if (!state.serviceAvailable) {
      toast("AI generation is not configured. Try the labelled demo quiz.");
      return;
    }
    const button = $("generate-quiz");
    const feedback = $("generation-feedback");
    button.disabled = true;
    button.querySelector(".button-label").textContent = "Generating…";
    feedback.hidden = false;
    feedback.className = "form-feedback";
    feedback.textContent = "Generating and validating your question set…";
    try {
      const response = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ ...config, materials: state.files.map(({ name, text }) => ({ name, text })) })
      });
      if (!response.ok) throw new Error(`Generation failed (HTTP ${response.status}).`);
      const payload = await response.json();
      const questions = normaliseQuestions(payload, config);
      beginTest(questions, config);
    } catch (error) {
      feedback.className = "form-feedback error";
      feedback.textContent = error.message || "Could not generate the test.";
    } finally {
      button.querySelector(".button-label").textContent = "Generate AI test";
      updateGenerateButton();
    }
  }

  function startDemo() {
    const config = { ...configFromForm(), count: demoQuestions.length, minutes: 10, negativeMarking: true, negativeValue: .25, shuffleQuestions: false, shuffleOptions: false };
    beginTest(demoQuestions, config, true);
  }

  function init() {
    showView("setup-view");
    document.querySelectorAll(".nav-link").forEach((button) => button.addEventListener("click", () => {
      if (button.dataset.view === "dashboard-view") renderDashboard();
      if (button.dataset.view === "bank-view") renderBank();
      showView(button.dataset.view);
    }));
    $("browse-files").addEventListener("click", (event) => { event.stopPropagation(); $("pdf-input").click(); });
    $("drop-zone").addEventListener("click", (event) => { if (!event.target.closest("button")) $("pdf-input").click(); });
    $("drop-zone").addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); $("pdf-input").click(); } });
    $("pdf-input").addEventListener("change", (event) => { addFiles(event.target.files); event.target.value = ""; });
    ["dragenter", "dragover"].forEach((eventName) => $("drop-zone").addEventListener(eventName, (event) => { event.preventDefault(); $("drop-zone").classList.add("dragover"); }));
    ["dragleave", "drop"].forEach((eventName) => $("drop-zone").addEventListener(eventName, (event) => { event.preventDefault(); $("drop-zone").classList.remove("dragover"); }));
    $("drop-zone").addEventListener("drop", (event) => addFiles(event.dataTransfer.files));
    $("question-count").addEventListener("change", () => { $("custom-count-wrap").hidden = $("question-count").value !== "custom"; });
    $("full-mock").addEventListener("click", () => { $("question-count").value = "100"; $("duration-minutes").value = "120"; $("custom-count-wrap").hidden = true; });
    $("generate-quiz").addEventListener("click", generateWithAI);
    $("demo-quiz").addEventListener("click", startDemo);
    $("save-next").addEventListener("click", () => {
      if (state.current < state.questions.length - 1) state.current += 1;
      renderQuestion();
      persistActive();
    });
    $("previous-question").addEventListener("click", () => { state.current = Math.max(0, state.current - 1); renderQuestion(); persistActive(); });
    $("clear-answer").addEventListener("click", () => { delete state.answers[state.questions[state.current]?.id]; renderQuestion(); persistActive(); });
    $("mark-review").addEventListener("click", () => {
      const id = state.questions[state.current]?.id;
      if (!id) return;
      state.marked[id] = !state.marked[id];
      renderQuestion();
      persistActive();
    });
    $("submit-test").addEventListener("click", requestSubmit);
    $("submit-test-side").addEventListener("click", requestSubmit);
    $("return-to-test").addEventListener("click", () => $("submit-dialog").close());
    $("confirm-submit").addEventListener("click", submitTest);
    $("fullscreen-toggle").addEventListener("click", async () => {
      try {
        if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
        else await document.exitFullscreen();
      } catch { toast("Full-screen mode is not available in this browser."); }
    });
    $("review-filter").addEventListener("change", () => { if (state.lastResult) renderReviewList(state.lastResult); });
    $("retry-incorrect").addEventListener("click", () => {
      const incorrect = state.lastResult?.reviewed.filter((question) => question.result === "incorrect") || [];
      if (!incorrect.length) { toast("There are no incorrect answers to reattempt."); return; }
      beginTest(incorrect, { ...state.config, count: incorrect.length, minutes: Math.max(1, Math.ceil(incorrect.length * .75)) }, state.demo);
    });
    $("results-home").addEventListener("click", () => showView("setup-view"));
    $("results-dashboard").addEventListener("click", () => { renderDashboard(); showView("dashboard-view"); });
    $("download-results").addEventListener("click", () => {
      if (!state.lastResult) return;
      const data = state.lastResult;
      download("elite-examination-analysis.json", JSON.stringify({ date: data.date, score: data.score, maxScore: data.maxScore, correct: data.correct, incorrect: data.incorrect, unanswered: data.unanswered, questions: data.reviewed }, null, 2), "application/json");
    });
    $("print-results").addEventListener("click", () => window.print());
    $("clear-history").addEventListener("click", () => {
      if (window.confirm("Clear all saved test history from this device?")) { writeStorage(STORAGE.history, []); renderDashboard(); }
    });
    $("export-bank").addEventListener("click", () => download("elite-question-bank.json", JSON.stringify(readStorage(STORAGE.bank, []), null, 2), "application/json"));
    $("bank-revision").addEventListener("click", () => {
      const bank = readStorage(STORAGE.bank, []);
      if (bank.length) beginTest(bank, { ...configFromForm(), count: bank.length, minutes: Math.max(1, bank.length), shuffleQuestions: false }, false);
    });
    document.querySelectorAll(".close-dialog").forEach((button) => button.addEventListener("click", () => $("preview-dialog").close()));
    $("preview-dialog").addEventListener("close", () => { $("preview-frame").src = "about:blank"; });
    $("theme-toggle").addEventListener("click", () => {
      const dark = document.body.classList.toggle("dark");
      localStorage.setItem(STORAGE.theme, dark ? "dark" : "light");
      $("theme-toggle").setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
    });
    if (readStorage(STORAGE.theme, "light") === "dark") { document.body.classList.add("dark"); $("theme-toggle").setAttribute("aria-label", "Switch to light theme"); }
    const saved = readStorage(STORAGE.active, null);
    if (saved?.questions?.length) {
      $("resume-banner").hidden = false;
      $("resume-description").textContent = `${saved.questions.length} questions · saved on this device.`;
      $("resume-test").addEventListener("click", () => resumeActive(saved));
      $("discard-resume").addEventListener("click", () => { writeStorage(STORAGE.active, null); $("resume-banner").hidden = true; });
    }
    renderBank();
    checkService();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
