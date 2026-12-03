(() => {
  const elements = {
    connectionPill: document.querySelector("#connection-pill"),
    connectionLabel: document.querySelector("#connection-label"),
    questionDate: document.querySelector("#question-date"),
    resetClock: document.querySelector("#reset-clock"),
    questionPrompt: document.querySelector("#question-prompt"),
    questionContext: document.querySelector("#question-context"),
    voteForm: document.querySelector("#vote-form"),
    answerInput: document.querySelector("#answer-input"),
    answerOutput: document.querySelector("#answer-output"),
    answerSlider: document.querySelector("#answer-slider"),
    unitLabel: document.querySelector("#unit-label"),
    minLabel: document.querySelector("#min-label"),
    maxLabel: document.querySelector("#max-label"),
    submitButton: document.querySelector("#submit-vote"),
    submitLabel: document.querySelector("#submit-label"),
    voteMessage: document.querySelector("#vote-message"),
    meanValue: document.querySelector("#mean-value"),
    meanUnit: document.querySelector("#mean-unit"),
    medianValue: document.querySelector("#median-value"),
    responseCount: document.querySelector("#response-count"),
    yourAnswerNote: document.querySelector("#your-answer-note"),
    setupPanel: document.querySelector("#setup-panel"),
    footerYear: document.querySelector("#footer-year"),
  };

  const config = window.GOLDEN_MEAN_CONFIG || {};
  const tokenStorageKey = "golden-mean:browser-token:v1";
  const requestBase = String(config.supabaseUrl || "").replace(/\/+$/, "");
  const publishableKey = String(config.supabasePublishableKey || "").trim();
  let browserToken = null;
  let storageAvailable = true;
  let currentState = null;
  let refreshInFlight = null;
  let isSubmitting = false;
  let expiryTime = 0;
  let expiryRefreshStarted = false;

  elements.footerYear.textContent = String(new Date().getFullYear());

  function setConnection(state, label) {
    elements.connectionPill.dataset.state = state;
    elements.connectionLabel.textContent = label;
  }

  function setMessage(message, state = "") {
    elements.voteMessage.textContent = message;
    if (state) {
      elements.voteMessage.dataset.state = state;
    } else {
      delete elements.voteMessage.dataset.state;
    }
  }

  function hasValidConfiguration() {
    try {
      const parsedUrl = new URL(requestBase);
      const isSecure = parsedUrl.protocol === "https:";
      const isLocalDevelopment =
        parsedUrl.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(parsedUrl.hostname);

      return (
        (isSecure || isLocalDevelopment) &&
        !requestBase.includes("YOUR_PROJECT_REF") &&
        publishableKey.startsWith("sb_publishable_") &&
        !publishableKey.includes("REPLACE_WITH_YOUR_KEY")
      );
    } catch {
      return false;
    }
  }

  function makeBrowserToken() {
    if (!window.crypto || typeof window.crypto.getRandomValues !== "function") {
      throw new Error("A secure browser is required to create a random poll token.");
    }

    const bytes = window.crypto.getRandomValues(new Uint8Array(32));
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function getBrowserToken() {
    try {
      const existing = window.localStorage.getItem(tokenStorageKey);
      if (/^[0-9a-f]{64}$/.test(existing || "")) {
        return existing;
      }
    } catch {
      storageAvailable = false;
    }

    const token = makeBrowserToken();
    try {
      window.localStorage.setItem(tokenStorageKey, token);
    } catch {
      storageAvailable = false;
    }
    return token;
  }

  function formatNumber(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) {
      return "—";
    }
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(Number(value));
  }

  function formatDate(dateString) {
    const date = new Date(`${dateString}T00:00:00+09:00`);
    return new Intl.DateTimeFormat(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
      timeZone: "Asia/Seoul",
    }).format(date);
  }

  function setAnswerControlsEnabled(enabled) {
    const canUseControls = enabled && !isSubmitting;
    elements.answerInput.disabled = !canUseControls;
    elements.answerSlider.disabled = !canUseControls;
    elements.submitButton.disabled = !canUseControls || !isValidAnswer();
  }

  function isValidAnswer() {
    if (!currentState || elements.answerInput.value.trim() === "") {
      return false;
    }

    const answer = Number(elements.answerInput.value);
    const { min, max, step } = currentState.question;
    if (!Number.isFinite(answer) || answer < Number(min) || answer > Number(max)) {
      return false;
    }

    const distanceInSteps = (answer - Number(min)) / Number(step);
    return Math.abs(distanceInSteps - Math.round(distanceInSteps)) < 1e-8;
  }

  function updateAnswerPreview() {
    const rawValue = elements.answerInput.value.trim();
    if (!rawValue || !Number.isFinite(Number(rawValue))) {
      elements.answerOutput.textContent = "—";
    } else {
      elements.answerOutput.textContent = `${formatNumber(rawValue)} ${currentState?.question.unit || ""}`.trim();
      if (currentState) {
        const number = Number(rawValue);
        const min = Number(currentState.question.min);
        const max = Number(currentState.question.max);
        elements.answerSlider.value = String(Math.max(min, Math.min(max, number)));
      }
    }
    setAnswerControlsEnabled(Boolean(currentState));
  }

  function renderClock() {
    if (!expiryTime) {
      elements.resetClock.textContent = "Resets at midnight KST";
      return;
    }

    const remaining = Math.max(0, Math.floor((expiryTime - Date.now()) / 1000));
    if (remaining === 0) {
      elements.resetClock.textContent = "Changing questions…";
      if (!expiryRefreshStarted) {
        expiryRefreshStarted = true;
        window.setTimeout(() => refreshState(true), 250);
      }
      return;
    }

    const hours = Math.floor(remaining / 3600);
    const minutes = Math.floor((remaining % 3600) / 60);
    elements.resetClock.textContent = `Resets in ${hours}h ${String(minutes).padStart(2, "0")}m KST`;
  }

  function renderState(state) {
    currentState = state;
    expiryTime = new Date(state.expires_at).getTime();
    expiryRefreshStarted = false;

    const { question, results } = state;
    const min = Number(question.min);
    const max = Number(question.max);
    const step = Number(question.step);

    elements.questionDate.textContent = `${formatDate(state.date)} · Korea Standard Time`;
    elements.questionPrompt.textContent = question.prompt;
    elements.questionContext.textContent = question.context;
    elements.unitLabel.textContent = question.unit;
    elements.minLabel.textContent = `${formatNumber(min)} ${question.unit}`;
    elements.maxLabel.textContent = `${formatNumber(max)} ${question.unit}`;

    elements.answerInput.min = String(min);
    elements.answerInput.max = String(max);
    elements.answerInput.step = String(step);
    elements.answerSlider.min = String(min);
    elements.answerSlider.max = String(max);
    elements.answerSlider.step = String(step);

    const savedAnswer = results.my_vote === null ? null : Number(results.my_vote);
    if (savedAnswer !== null) {
      elements.answerInput.value = String(savedAnswer);
      elements.answerSlider.value = String(savedAnswer);
      elements.submitLabel.textContent = "Update my number";
      elements.yourAnswerNote.textContent = `Your number is ${formatNumber(savedAnswer)} ${question.unit}. You can change it until the day ends.`;
      setMessage("Your answer is saved for this browser.");
    } else {
      elements.answerInput.value = "";
      elements.answerSlider.value = String(min + (max - min) / 2);
      elements.submitLabel.textContent = "Save my number";
      elements.yourAnswerNote.textContent = "Your answer can be changed until the day ends.";
      setMessage("Move the slider or type a number, then save it.");
    }

    elements.answerOutput.textContent = savedAnswer === null
      ? "—"
      : `${formatNumber(savedAnswer)} ${question.unit}`;
    const responseCount = Number(results.count || 0);
    const canShowAggregate = responseCount >= 3;
    elements.meanValue.textContent = canShowAggregate ? formatNumber(results.mean) : "—";
    elements.meanUnit.textContent = canShowAggregate
      ? question.unit
      : responseCount === 0
        ? "Waiting for the first answer"
        : `${3 - responseCount} more ${responseCount === 2 ? "response" : "responses"} to reveal the crowd numbers`;
    elements.medianValue.textContent = canShowAggregate ? formatNumber(results.median) : "—";
    elements.responseCount.textContent = new Intl.NumberFormat().format(responseCount);

    if (storageAvailable) {
      setConnection("ready", "Poll is live");
    } else {
      setConnection("ready", "Poll is live · this tab only");
      setMessage("Browser storage is unavailable; this answer may not be remembered after you leave this tab.");
    }

    renderClock();
    setAnswerControlsEnabled(true);
  }

  async function callRpc(functionName, body) {
    const response = await window.fetch(`${requestBase}/rest/v1/rpc/${functionName}`, {
      method: "POST",
      headers: {
        apikey: publishableKey,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });

    const responseText = await response.text();
    let responseData = null;
    try {
      responseData = responseText ? JSON.parse(responseText) : null;
    } catch {
      responseData = null;
    }

    if (!response.ok) {
      const error = new Error(
        responseData?.message || responseData?.hint || "The poll service returned an error.",
      );
      error.code = responseData?.code || "";
      throw error;
    }

    return responseData;
  }

  async function refreshState(quiet = false) {
    if (refreshInFlight) {
      return refreshInFlight;
    }

    if (!quiet) {
      setConnection("loading", "Refreshing");
    }

    refreshInFlight = callRpc("gm_get_daily_state", {
      p_browser_token: browserToken,
    })
      .then((state) => {
        if (!state?.question || !state?.results || !state?.expires_at) {
          throw new Error("The daily poll response is incomplete.");
        }
        renderState(state);
        return state;
      })
      .catch((error) => {
        setConnection("error", "Poll unavailable");
        setMessage(
          "Could not load today’s poll. Check the Supabase URL, publishable key, and SQL migration, then refresh.",
          "error",
        );
        console.error("Golden Mean could not load its daily state:", error);
        return null;
      })
      .finally(() => {
        refreshInFlight = null;
      });

    return refreshInFlight;
  }

  async function submitVote(event) {
    event.preventDefault();
    if (!currentState || isSubmitting || !isValidAnswer()) {
      updateAnswerPreview();
      return;
    }

    isSubmitting = true;
    setAnswerControlsEnabled(false);
    setMessage("Saving your number…");

    try {
      const updatedState = await callRpc("gm_cast_daily_vote", {
        p_browser_token: browserToken,
        p_expected_question_id: Number(currentState.question.id),
        p_expected_date: currentState.date,
        p_value: Number(elements.answerInput.value),
      });

      renderState(updatedState);
      setMessage("Saved. Thanks for adding your perspective.");
    } catch (error) {
      if (String(error.message).toLowerCase().includes("question has ended")) {
        setMessage("That question just ended. Loading the new one…");
        await refreshState(true);
      } else if (String(error.message).toLowerCase().includes("choose a number")) {
        setMessage("Choose a number in the range shown above.", "error");
      } else {
        setMessage("Could not save your number. Check your connection and try again.", "error");
        console.error("Golden Mean could not save a vote:", error);
      }
    } finally {
      isSubmitting = false;
      setAnswerControlsEnabled(Boolean(currentState));
    }
  }

  elements.answerInput.addEventListener("input", updateAnswerPreview);
  elements.answerSlider.addEventListener("input", () => {
    elements.answerInput.value = elements.answerSlider.value;
    updateAnswerPreview();
  });
  elements.voteForm.addEventListener("submit", submitVote);
  window.setInterval(renderClock, 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && currentState) {
      refreshState(true);
    }
  });

  if (!hasValidConfiguration()) {
    setConnection("setup", "Setup needed");
    elements.questionPrompt.textContent = "Your daily question starts here.";
    elements.questionContext.textContent = "Connect a Supabase project to open the poll to everyone.";
    elements.questionDate.textContent = "One shared question · every 24 hours";
    setMessage("Add a Supabase project URL and publishable key to config.js.", "error");
    elements.setupPanel.hidden = false;
    return;
  }

  try {
    browserToken = getBrowserToken();
    refreshState();
  } catch (error) {
    setConnection("error", "Secure browser required");
    setMessage(error.message, "error");
  }
})();
