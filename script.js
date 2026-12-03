(() => {
  const elements = {
    questionPrompt: document.querySelector("#question-prompt"),
    resetClock: document.querySelector("#reset-clock"),
    voteForm: document.querySelector("#vote-form"),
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
    medianUnit: document.querySelector("#median-unit"),
    responseCount: document.querySelector("#response-count"),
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
  let hasAnswerSelection = false;
  let expiryTime = 0;
  let expiryRefreshStarted = false;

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

  function setAnswerControlsEnabled(enabled) {
    const canUseControls = enabled && !isSubmitting;
    elements.answerSlider.disabled = !canUseControls;
    elements.submitButton.disabled = !canUseControls || !isValidAnswer();
  }

  function isValidAnswer() {
    if (!currentState || !hasAnswerSelection) {
      return false;
    }

    const answer = Number(elements.answerSlider.value);
    const { min, max, step } = currentState.question;
    if (!Number.isFinite(answer) || answer < Number(min) || answer > Number(max)) {
      return false;
    }

    const distanceInSteps = (answer - Number(min)) / Number(step);
    return Math.abs(distanceInSteps - Math.round(distanceInSteps)) < 1e-8;
  }

  function updateAnswerPreview() {
    elements.answerOutput.textContent = hasAnswerSelection && currentState
      ? formatNumber(elements.answerSlider.value)
      : "—";
    setAnswerControlsEnabled(Boolean(currentState));
  }

  function getNeutralSliderValue(min, max, step) {
    const intervalCount = Math.round((max - min) / step);
    const middleInterval = Math.round(intervalCount / 2);
    return Number((min + middleInterval * step).toFixed(8));
  }

  function renderClock() {
    if (!Number.isFinite(expiryTime) || !expiryTime) {
      elements.resetClock.textContent = "New question at midnight KST";
      return;
    }

    const remaining = Math.max(0, Math.floor((expiryTime - Date.now()) / 1000));
    if (remaining === 0) {
      elements.resetClock.textContent = "New question loading…";
      if (!expiryRefreshStarted) {
        expiryRefreshStarted = true;
        window.setTimeout(refreshState, 250);
      }
      return;
    }

    const hours = Math.floor(remaining / 3600);
    const minutes = Math.floor((remaining % 3600) / 60);
    elements.resetClock.textContent =
      `New question in ${hours}h ${String(minutes).padStart(2, "0")}m (KST)`;
  }

  function renderState(state) {
    currentState = state;
    expiryTime = new Date(state.expires_at).getTime();
    expiryRefreshStarted = false;

    const { question, results } = state;
    const min = Number(question.min);
    const max = Number(question.max);
    const step = Number(question.step);

    elements.questionPrompt.textContent = question.prompt;
    elements.unitLabel.textContent = question.unit;
    elements.minLabel.textContent = formatNumber(min);
    elements.maxLabel.textContent = formatNumber(max);
    elements.answerSlider.min = String(min);
    elements.answerSlider.max = String(max);
    elements.answerSlider.step = String(step);

    const savedAnswer =
      results.my_vote === null || results.my_vote === undefined
        ? null
        : Number(results.my_vote);
    hasAnswerSelection = savedAnswer !== null;
    elements.answerSlider.value = String(
      savedAnswer ?? getNeutralSliderValue(min, max, step),
    );
    elements.submitLabel.textContent = savedAnswer === null ? "Submit" : "Update";
    elements.answerOutput.textContent = hasAnswerSelection ? formatNumber(savedAnswer) : "—";

    const responseCount = Number(results.count || 0);
    const canShowAggregate = responseCount >= 3;
    elements.meanValue.textContent = canShowAggregate ? formatNumber(results.mean) : "—";
    elements.meanUnit.textContent = canShowAggregate ? question.unit : "";
    elements.medianValue.textContent = canShowAggregate ? formatNumber(results.median) : "—";
    elements.medianUnit.textContent = canShowAggregate ? question.unit : "";
    elements.responseCount.textContent = new Intl.NumberFormat().format(responseCount);

    setMessage(
      storageAvailable ? "" : "This browser may not remember your answer after you close this tab.",
    );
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

  async function refreshState() {
    if (refreshInFlight) {
      return refreshInFlight;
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
        if (!currentState) {
          elements.questionPrompt.textContent = "Today’s question is unavailable.";
        }
        setMessage("Could not load the poll. Check the connection and try again.", "error");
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
    setMessage("Saving…");

    try {
      const updatedState = await callRpc("gm_cast_daily_vote", {
        p_browser_token: browserToken,
        p_expected_question_id: Number(currentState.question.id),
        p_expected_date: currentState.date,
        p_value: Number(elements.answerSlider.value),
      });

      renderState(updatedState);
      setMessage("Saved.");
    } catch (error) {
      if (String(error.message).toLowerCase().includes("question has ended")) {
        setMessage("Question ended. Loading the next one…");
        await refreshState();
      } else if (String(error.message).toLowerCase().includes("choose a number")) {
        setMessage("Choose a value in the displayed range.", "error");
      } else {
        setMessage("Could not save. Check the connection and try again.", "error");
        console.error("Golden Mean could not save a vote:", error);
      }
    } finally {
      isSubmitting = false;
      setAnswerControlsEnabled(Boolean(currentState));
    }
  }

  elements.answerSlider.addEventListener("input", () => {
    hasAnswerSelection = true;
    updateAnswerPreview();
  });
  elements.voteForm.addEventListener("submit", submitVote);
  window.setInterval(renderClock, 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && currentState) {
      refreshState();
    }
  });

  if (!hasValidConfiguration()) {
    elements.questionPrompt.textContent = "Today’s question is unavailable.";
    setMessage("Add the Supabase URL and publishable key in config.js.", "error");
    return;
  }

  try {
    browserToken = getBrowserToken();
    refreshState();
  } catch (error) {
    elements.questionPrompt.textContent = "Open the poll over HTTPS to vote.";
    setMessage(error.message, "error");
  }
})();
