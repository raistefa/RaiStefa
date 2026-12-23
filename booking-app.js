const config = window.BRINCA_CONFIG ?? {};
const supabaseUrl = (config.supabaseUrl ?? "").replace(/\/+$/, "");
const anonKey = config.supabaseAnonKey ?? "";
const backendConfigured = Boolean(supabaseUrl && anonKey);
const backendPartiallyConfigured = Boolean(supabaseUrl || anonKey) && !backendConfigured;

const form = document.querySelector("#form-reserva");
const cityField = document.querySelector("#cidade");
const dateField = document.querySelector("#data");
const timeField = document.querySelector("#horario");
const phoneField = document.querySelector("#telefone");
const addressField = document.querySelector("#endereco");
const statusMessage = document.querySelector("#mensagem-status");
const availabilityStatus = document.querySelector("#status-disponibilidade");
const calendarDays = document.querySelector("#dias-calendario");
const calendarTitle = document.querySelector("#mes-calendario");
const submitButton = document.querySelector("#submit-booking");
const exportButton = document.querySelector("#exportar-csv");
const reservationsList = document.querySelector("#lista-reservas");
const modeLabel = document.querySelector("#modo-sistema");
const privacyNote = document.querySelector("#privacy-note");
const totalReservations = document.querySelector("#total-reservas");
const upcomingReservations = document.querySelector("#proximas-reservas");
const consentField = document.querySelector("#consentimento-whatsapp");
const consentContainer = consentField.closest(".field");
const honeypotField = document.querySelector("#site");

const storageKey = "reservasPulaPula";
let demoReservations = [];
let bookedDates = new Set();
let availabilityLoaded = false;
let availabilityRequest = 0;
let captchaToken = "";
let captchaWidgetId = null;
let calendarYear;
let calendarMonth;

function fortalezaParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function todayInFortaleza() {
  const parts = fortalezaParts();
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function timeInFortaleza() {
  const parts = fortalezaParts();
  return `${parts.hour}:${parts.minute}`;
}

function dateToIso(year, month, day) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function weekDayForDate(isoDate) {
  return new Date(`${isoDate}T00:00:00.000Z`).getUTCDay();
}

function formatDate(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day, 12).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "long",
    year: "numeric"
  });
}

function showStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("error", isError);
}

function setSubmitAvailability() {
  const missingCaptcha = backendConfigured && !config.turnstileSiteKey;
  const waitingForCaptcha = backendConfigured && Boolean(config.turnstileSiteKey) && !captchaToken;
  submitButton.disabled = backendPartiallyConfigured ||
    (backendConfigured && (!availabilityLoaded || missingCaptcha || waitingForCaptcha));
}

function loadDemoReservations() {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (!Array.isArray(stored)) throw new TypeError("Formato de agendamentos inválido.");
    demoReservations = stored
      .filter((booking) => booking && typeof booking === "object")
      .map((booking) => ({
        id: String(booking.id ?? `${Date.now()}-${Math.random()}`),
        name: String(booking.name ?? booking.nome ?? ""),
        phone: String(booking.phone ?? booking.telefone ?? ""),
        city: booking.city === "Itaitinga" ? "Itaitinga" : "Fortaleza",
        date: String(booking.date ?? booking.eventDate ?? booking.data ?? ""),
        time: String(booking.time ?? booking.eventTime ?? booking.horario ?? "18:00"),
        address: String(booking.address ?? booking.endereco ?? ""),
        notes: String(booking.notes ?? booking.observacoes ?? "")
      }))
      .filter((booking) => /^\d{4}-\d{2}-\d{2}$/.test(booking.date));
  } catch (error) {
    console.error("Não foi possível carregar as solicitações de demonstração.", error);
    showStatus("Não foi possível ler os dados locais desta demonstração.", true);
  }
}

function saveDemoReservations() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(demoReservations));
    return true;
  } catch (error) {
    console.error("Não foi possível salvar as solicitações de demonstração.", error);
    showStatus("Não foi possível salvar no navegador. Verifique o espaço disponível.", true);
    return false;
  }
}

async function callFunction(name, { method = "GET", query = "", body } = {}) {
  const response = await fetch(`${supabaseUrl}/functions/v1/${name}${query}`, {
    method,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      ...(body ? { "Content-Type": "application/json" } : {})
    },
    ...(body ? { body: JSON.stringify(body) } : {})
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error ?? "Não foi possível concluir a solicitação.");
    error.code = result.code ?? "";
    throw error;
  }
  return result;
}

function monthKey() {
  return `${calendarYear}-${String(calendarMonth).padStart(2, "0")}`;
}

function getDemoBookedDates() {
  return new Set(
    demoReservations
      .filter((booking) => booking.city === cityField.value && booking.date.startsWith(`${monthKey()}-`))
      .map((booking) => booking.date)
  );
}

async function loadAvailability() {
  const requestId = ++availabilityRequest;
  availabilityLoaded = !backendConfigured;
  setSubmitAvailability();
  availabilityStatus.textContent = backendConfigured
    ? "Consultando a agenda..."
    : "Prévia local: as reservas não são compartilhadas nem enviadas ao WhatsApp.";

  try {
    if (backendConfigured) {
      const result = await callFunction(
        "availability",
        { query: `?city=${encodeURIComponent(cityField.value)}&month=${monthKey()}` }
      );
      if (!Array.isArray(result.bookedDates)) {
        throw new Error("A resposta da agenda está em formato inválido.");
      }
      if (requestId !== availabilityRequest) return;
      bookedDates = new Set(result.bookedDates);
    } else {
      bookedDates = getDemoBookedDates();
    }

    availabilityLoaded = true;
    totalReservations.textContent = String(bookedDates.size);
    upcomingReservations.textContent = "1";
    availabilityStatus.textContent = backendConfigured
      ? `${cityField.value}: ${bookedDates.size} data(s) ocupada(s) neste mês.`
      : `${cityField.value}: demonstração salva somente neste navegador.`;
    showDemoReservations();
    renderCalendar();
  } catch (error) {
    if (requestId !== availabilityRequest) return;
    console.error("Availability lookup failed.", error);
    availabilityLoaded = false;
    availabilityStatus.textContent = "Não foi possível consultar a agenda online. Tente novamente.";
    setSubmitAvailability();
    renderCalendar();
  }
  setSubmitAvailability();
}

function hasFutureStartTime(isoDate) {
  const weekDay = weekDayForDate(isoDate);
  const weekend = weekDay === 0 || weekDay === 6;
  const earliest = weekend ? "08:00" : "18:00";
  const latest = weekend ? "22:00" : "23:59";
  const now = todayInFortaleza();
  const minimum = isoDate === now && timeInFortaleza() > earliest
    ? timeInFortaleza()
    : earliest;
  return minimum <= latest;
}

function updateTimeRules() {
  const date = dateField.value;
  if (!date) {
    timeField.min = "";
    timeField.max = "";
    timeField.setCustomValidity("");
    return;
  }

  const day = weekDayForDate(date);
  const weekend = day === 0 || day === 6;
  const earliest = weekend ? "08:00" : "18:00";
  const latest = weekend ? "22:00" : "23:59";
  const now = todayInFortaleza();
  timeField.min = date === now && timeInFortaleza() > earliest
    ? timeInFortaleza()
    : earliest;
  timeField.max = latest;

  const invalidTime = timeField.value &&
    (timeField.value < timeField.min || timeField.value > latest);
  timeField.setCustomValidity(
    invalidTime
      ? weekend
        ? "No fim de semana, escolha um horário entre 8h e 22h."
        : "Em dias úteis, o início é a partir das 18h."
      : ""
  );
}

function renderCalendar() {
  calendarDays.replaceChildren();
  const monthDate = new Date(Date.UTC(calendarYear, calendarMonth - 1, 1));
  calendarTitle.textContent = new Intl.DateTimeFormat("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(monthDate);

  const firstWeekDay = monthDate.getUTCDay();
  const numberOfDays = new Date(Date.UTC(calendarYear, calendarMonth, 0)).getUTCDate();
  for (let spacer = 0; spacer < firstWeekDay; spacer += 1) {
    const empty = document.createElement("span");
    empty.className = "calendar-spacer";
    empty.setAttribute("aria-hidden", "true");
    calendarDays.append(empty);
  }

  for (let day = 1; day <= numberOfDays; day += 1) {
    const date = dateToIso(calendarYear, calendarMonth, day);
    const button = document.createElement("button");
    const isBooked = bookedDates.has(date);
    const isPast = date < todayInFortaleza();
    const noRemainingTime = !hasFutureStartTime(date);
    button.type = "button";
    button.className = "calendar-day";
    button.textContent = String(day);
    button.setAttribute("aria-label", `${formatDate(date)}${isBooked ? ", ocupado" : ", disponível"}`);
    button.disabled = isPast || isBooked || noRemainingTime || (backendConfigured && !availabilityLoaded);
    if (isBooked) button.classList.add("booked");
    if (date === dateField.value) button.classList.add("selected");
    button.addEventListener("click", () => {
      dateField.value = date;
      updateTimeRules();
      renderCalendar();
      availabilityStatus.textContent = isBooked
        ? `${formatDate(date)} está ocupado em ${cityField.value}.`
        : `${formatDate(date)} está disponível em ${cityField.value}.`;
      timeField.focus();
    });
    calendarDays.append(button);
  }
}

function changeCalendarMonth(amount) {
  const next = new Date(Date.UTC(calendarYear, calendarMonth - 1 + amount, 1));
  calendarYear = next.getUTCFullYear();
  calendarMonth = next.getUTCMonth() + 1;
  loadAvailability();
}

function phoneDigits(value) {
  return value.replace(/\D/g, "").slice(0, 11);
}

function formatPhone(value) {
  const digits = phoneDigits(value);
  if (digits.length <= 2) {
    return digits.length === 2 ? `(${digits})` : digits ? `(${digits}` : "";
  }
  const ddd = digits.slice(0, 2);
  const number = digits.slice(2);
  const prefixLength = digits.length > 10 ? 5 : 4;
  const prefix = number.slice(0, prefixLength);
  const suffix = number.slice(prefixLength);
  return `(${ddd}) ${prefix}${suffix ? `-${suffix}` : ""}`;
}

function showDemoReservations() {
  reservationsList.replaceChildren();
  exportButton.hidden = backendConfigured || demoReservations.length === 0;
  if (backendConfigured) {
    reservationsList.hidden = true;
    return;
  }

  reservationsList.hidden = false;
  const cityBookings = demoReservations
    .filter((booking) => booking.city === cityField.value)
    .sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));

  if (cityBookings.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const content = document.createElement("div");
    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "🗓️";
    const title = document.createElement("strong");
    title.textContent = "Nenhuma reserva de demonstração";
    const description = document.createElement("p");
    description.textContent = "No modo online, os dados dos clientes não são exibidos nesta página pública.";
    content.append(icon, title, description);
    empty.append(content);
    reservationsList.append(empty);
    return;
  }

  for (const booking of cityBookings) {
    const item = document.createElement("article");
    item.className = "reservation";
    const dateTile = document.createElement("div");
    dateTile.className = "date-tile";
    const [year, month, day] = booking.date.split("-").map(Number);
    const dateNumber = document.createElement("strong");
    dateNumber.textContent = String(day).padStart(2, "0");
    const monthName = document.createElement("span");
    monthName.textContent = new Date(year, month - 1, day, 12)
      .toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
    dateTile.append(dateNumber, monthName);

    const details = document.createElement("div");
    details.className = "reservation-details";
    const name = document.createElement("h3");
    name.textContent = booking.name;
    const event = document.createElement("p");
    event.textContent = `${formatDate(booking.date)} · ${booking.time}`;
    details.append(name, event);

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "remove-button";
    removeButton.textContent = "Remover";
    removeButton.addEventListener("click", () => {
      if (!window.confirm(`Remover a reserva de demonstração de ${booking.name}?`)) return;
      demoReservations = demoReservations.filter((saved) => saved.id !== booking.id);
      if (saveDemoReservations()) {
        showStatus("Reserva removida da demonstração.");
        loadAvailability();
      }
    });
    item.append(dateTile, details, removeButton);
    reservationsList.append(item);
  }
}

function exportDemoCsv() {
  const columns = ["Cliente", "Telefone", "Cidade", "Data", "Horário", "Endereço", "Observações"];
  const rows = demoReservations.map((booking) => [
    booking.name, booking.phone, booking.city, formatDate(booking.date),
    booking.time, booking.address, booking.notes
  ]);
  const escapeCsv = (value) => {
    const text = String(value ?? "");
    const safeText = /^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text;
    return `"${safeText.replace(/"/g, '""')}"`;
  };
  const content = [columns, ...rows].map((row) => row.map(escapeCsv).join(";")).join("\r\n");
  const file = new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = "agendamentos-demonstracao.csv";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function submitDemoBooking(data) {
  if (bookedDates.has(data.date)) {
    throw new Error("Esta unidade já está ocupada nessa data. Escolha outra data.");
  }
  const booking = {
    id: `${Date.now()}-${Math.random()}`,
    name: data.name,
    phone: data.phone,
    city: data.city,
    date: data.date,
    time: data.time,
    address: data.address,
    notes: data.notes
  };
  demoReservations.push(booking);
  if (!saveDemoReservations()) {
    demoReservations = demoReservations.filter((saved) => saved.id !== booking.id);
    throw new Error("Não foi possível salvar a demonstração neste navegador.");
  }
  await loadAvailability();
  showStatus("Demonstração salva localmente. Nenhuma reserva real ou mensagem de WhatsApp foi enviada.");
}

async function submitOnlineBooking(data) {
  const result = await callFunction("book", {
    method: "POST",
    body: {
      name: data.name,
      phone: data.phone,
      city: data.city,
      eventDate: data.date,
      eventTime: data.time,
      address: data.address,
      notes: data.notes,
      whatsappConsent: consentField.checked,
      captchaToken,
      website: honeypotField.value
    }
  });

  showStatus(result.confirmationSent
    ? "Agendamento confirmado e confirmação enviada pelo WhatsApp."
    : "Vaga reservada. A confirmação pelo WhatsApp está pendente e será tentada novamente.");
  form.reset();
  dateField.min = todayInFortaleza();
  updateTimeRules();
  if (window.turnstile && captchaWidgetId !== null) {
    window.turnstile.reset(captchaWidgetId);
  }
  captchaToken = "";
  setSubmitAvailability();
  await loadAvailability();
}

function setupTurnstile() {
  if (!backendConfigured || !config.turnstileSiteKey) return;
  const script = document.createElement("script");
  script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  script.async = true;
  script.defer = true;
  script.onload = () => {
    captchaWidgetId = window.turnstile.render("#turnstile-widget", {
      sitekey: config.turnstileSiteKey,
      callback(token) {
        captchaToken = token;
        setSubmitAvailability();
      },
      "expired-callback"() {
        captchaToken = "";
        setSubmitAvailability();
      },
      "error-callback"() {
        captchaToken = "";
        showStatus("A validação anti-spam falhou. Atualize a página e tente novamente.", true);
        setSubmitAvailability();
      }
    });
  };
  script.onerror = () => {
    showStatus("Não foi possível carregar a validação anti-spam.", true);
    setSubmitAvailability();
  };
  document.head.append(script);
}

function initializeMode() {
  if (backendConfigured) {
    modeLabel.textContent = "Agenda online";
    consentContainer.hidden = false;
    consentField.required = true;
    privacyNote.lastElementChild.textContent =
      "A disponibilidade é compartilhada. A confirmação e o lembrete são enviados pelo WhatsApp após seu consentimento.";
    reservationsList.hidden = true;
    exportButton.hidden = true;
    if (!config.turnstileSiteKey) {
      showStatus("Configure a chave pública Cloudflare Turnstile antes de aceitar reservas online.", true);
    }
    setupTurnstile();
  } else {
    modeLabel.textContent = "Prévia local";
    consentContainer.hidden = true;
    consentField.required = false;
    privacyNote.lastElementChild.textContent =
      "Modo de demonstração: os dados ficam apenas neste navegador. Não confirma reservas nem envia mensagens pelo WhatsApp.";
  }

  if (backendPartiallyConfigured) {
    showStatus("A configuração do backend está incompleta. Preencha a URL e a chave pública no supabase-config.js.", true);
    submitButton.disabled = true;
  }
}

function validatePhone() {
  const count = phoneDigits(phoneField.value).length;
  phoneField.setCustomValidity(
    count > 0 && count < 10
      ? "Informe um telefone com DDD e pelo menos 10 números."
      : ""
  );
}

cityField.addEventListener("change", () => {
  loadAvailability();
});

dateField.addEventListener("input", () => {
  dateField.min = todayInFortaleza();
  updateTimeRules();
  if (dateField.value) {
    const [year, month] = dateField.value.split("-").map(Number);
    calendarYear = year;
    calendarMonth = month;
    loadAvailability();
  } else {
    renderCalendar();
  }
});

timeField.addEventListener("input", updateTimeRules);
phoneField.addEventListener("input", () => {
  phoneField.value = formatPhone(phoneField.value);
  validatePhone();
});

document.querySelector("#mes-anterior").addEventListener("click", () => changeCalendarMonth(-1));
document.querySelector("#mes-seguinte").addEventListener("click", () => changeCalendarMonth(1));
exportButton.addEventListener("click", exportDemoCsv);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  updateTimeRules();
  validatePhone();
  if (!form.reportValidity()) return;

  const date = dateField.value;
  if (!availabilityLoaded && backendConfigured) {
    showStatus("Aguarde a consulta da disponibilidade antes de enviar.", true);
    return;
  }
  if (bookedDates.has(date)) {
    showStatus("Esta unidade já está ocupada nessa data. Escolha outra.", true);
    return;
  }
  if (backendConfigured && (!config.turnstileSiteKey || !captchaToken)) {
    showStatus("Complete a validação anti-spam antes de continuar.", true);
    return;
  }

  const data = {
    name: form.elements.nome.value.trim(),
    phone: phoneField.value,
    city: cityField.value,
    date,
    time: timeField.value,
    address: addressField.value.trim(),
    notes: form.elements.observacoes.value.trim()
  };

  submitButton.disabled = true;
  showStatus(backendConfigured ? "Verificando disponibilidade e registrando..." : "Salvando demonstração...");
  try {
    if (backendConfigured) {
      await submitOnlineBooking(data);
    } else {
      await submitDemoBooking(data);
    }
  } catch (error) {
    console.error("Booking submission failed.", error);
    showStatus(error.message || "Não foi possível registrar o agendamento.", true);
    if (error.code === "date_unavailable") await loadAvailability();
    if (backendConfigured && window.turnstile && captchaWidgetId !== null) {
      captchaToken = "";
      window.turnstile.reset(captchaWidgetId);
    }
  } finally {
    setSubmitAvailability();
  }
});

const today = todayInFortaleza();
calendarYear = Number(today.slice(0, 4));
calendarMonth = Number(today.slice(5, 7));
dateField.min = today;
loadDemoReservations();
initializeMode();
updateTimeRules();
renderCalendar();
loadAvailability();
