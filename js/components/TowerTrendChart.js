import { CHART_CONSTANTS } from "../core/constants.js?v=20261220.7";

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

const AXES = Object.freeze([
  Object.freeze({ key: "x", label: "X Tilt", color: "#176ff2" }),
  Object.freeze({ key: "y", label: "Y Tilt", color: "#14833b" })
]);

const TOOLTIP_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Ho_Chi_Minh",
  month: "short",
  day: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});

const AXIS_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Ho_Chi_Minh",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23"
});

const AXIS_TIME_SECONDS = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Ho_Chi_Minh",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23"
});

const AXIS_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Ho_Chi_Minh",
  month: "2-digit",
  day: "2-digit"
});

function roundedRange(readings) {
  let minimum = 0;
  let maximum = 0;
  for (const { x, y } of readings) {
    minimum = Math.min(minimum, x, y);
    maximum = Math.max(maximum, x, y);
  }
  const span = maximum - minimum;
  const padding = Math.max(0.02, span * 0.1);
  const targetStep = (span + padding * 2) / 5;
  const exponent = Math.floor(Math.log10(targetStep));
  const magnitude = 10 ** exponent;
  const factor = [1, 2, 2.5, 5, 10].find(candidate => candidate * magnitude >= targetStep) ?? 10;
  const step = factor * magnitude;
  return {
    step,
    firstTick: minimum === 0 && maximum > 0 ? 0 : Math.floor((minimum - padding) / step),
    lastTick: maximum === 0 && minimum < 0 ? 0 : Math.ceil((maximum + padding) / step),
    decimals: Math.max(0, -exponent + (factor === 2.5 ? 1 : 0))
  };
}

function readingsSignature(readings) {
  let hash = 2166136261;
  readings.forEach((reading) => {
    const value = `${reading.timestamp}|${reading.x}|${reading.y};`;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
  });
  return `${readings.length}:${hash >>> 0}`;
}

export class TowerTrendChart {
  constructor(documentRef = document, browserWindow = window) {
    this.document = documentRef;
    this.window = browserWindow;
    this.canvas = documentRef.getElementById("towerTrendCanvas");
    this.tooltip = documentRef.getElementById("towerTrendTooltip");
    this.fallback = documentRef.getElementById("towerTrendFallback");
    this.context = null;
    this.readings = [];
    this.period = "day";
    this.metrics = null;
    this.hoverIndex = null;
    this.renderSignature = "";
    this.drawFrame = null;
    this.resizeObserver = null;
    this.abortController = new AbortController();

    this.bindEvents();
    this.observeSize();
  }

  listen(element, eventName, listener) {
    element?.addEventListener(eventName, listener, { signal: this.abortController.signal });
  }

  bindEvents() {
    this.canvas?.setAttribute("tabindex", "0");
    this.listen(this.canvas, "pointermove", (event) => this.handlePointerMove(event));
    this.listen(this.canvas, "pointerleave", () => this.clearHover());
    this.listen(this.canvas, "keydown", (event) => this.handleKeyboard(event));
  }

  observeSize() {
    if (!this.window.ResizeObserver || !this.canvas?.parentElement) {
      return;
    }
    this.resizeObserver = new this.window.ResizeObserver(() => {
      this.requestDraw();
    });
    this.resizeObserver.observe(this.canvas.parentElement);
  }

  render(readings, options = {}) {
    const nextReadings = Array.isArray(readings) ? readings : [];
    const nextPeriod = ["day", "month", "custom"].includes(options.period) ? options.period : "day";
    const nextSignature = `${nextPeriod}|${readingsSignature(nextReadings)}`;
    if (nextSignature === this.renderSignature) {
      return;
    }
    this.readings = nextReadings;
    this.period = nextPeriod;
    this.renderSignature = nextSignature;
    this.canvas?.setAttribute(
      "aria-label",
      `Line chart showing X and Y tower tilt for the selected ${nextPeriod} period`
    );
    this.hoverIndex = null;
    this.hideTooltip();
    this.requestDraw();
  }

  requestDraw() {
    if (this.drawFrame !== null || this.document.hidden) {
      return;
    }
    this.drawFrame = this.window.requestAnimationFrame(() => {
      this.drawFrame = null;
      this.draw();
    });
  }

  draw() {
    if (!this.canvas) {
      return;
    }
    if (!this.readings.length) {
      this.showFallback("No X/Y readings match the selected date range.");
      return;
    }

    try {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) {
        return;
      }
      const ratio = Math.min(CHART_CONSTANTS.maximumPixelRatio, this.window.devicePixelRatio || 1);
      const canvasWidth = Math.floor(rect.width * ratio);
      const canvasHeight = Math.floor(rect.height * ratio);
      if (this.canvas.width !== canvasWidth || this.canvas.height !== canvasHeight) {
        this.canvas.width = canvasWidth;
        this.canvas.height = canvasHeight;
      }
      this.context = this.canvas.getContext("2d");
      if (!this.context) {
        this.showFallback("Trend rendering is unavailable in this browser.");
        return;
      }

      this.hideFallback();
      this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
      this.context.clearRect(0, 0, rect.width, rect.height);
      this.drawChart(rect.width, rect.height);
    } catch (error) {
      this.window.console.error("Tower trend chart failed to render.", error);
      this.showFallback("The X/Y trend could not be rendered. Current tower values remain available.");
    }
  }

  drawChart(width, height) {
    const context = this.context;
    const padding = { left: 51, right: 18, top: 24, bottom: 39 };
    const chartWidth = Math.max(1, width - padding.left - padding.right);
    const chartHeight = Math.max(1, height - padding.top - padding.bottom);
    const { step, firstTick, lastTick, decimals } = roundedRange(this.readings);
    const ySpan = (lastTick - firstTick) * step;
    const firstTimestamp = this.readings[0].timestamp;
    const lastTimestamp = this.readings.at(-1).timestamp;
    const duration = lastTimestamp - firstTimestamp;
    const timeToX = timestamp => padding.left + (duration ? (timestamp - firstTimestamp) / duration * chartWidth : chartWidth / 2);
    const xAt = index => timeToX(this.readings[index].timestamp);
    const yAt = (value) => padding.top + ((lastTick * step - value) / ySpan) * chartHeight;
    this.metrics = { padding, chartWidth, chartHeight, xAt, firstTimestamp, duration };

    context.font = '10px Inter, "Segoe UI", sans-serif';
    context.textBaseline = "middle";
    for (let tick = firstTick; tick <= lastTick; tick += 1) {
      const value = tick * step;
      const y = yAt(value);
      context.beginPath();
      context.strokeStyle = tick === 0 ? "#9eafc1" : "#e3ebf4";
      context.lineWidth = 1;
      context.setLineDash(tick === 0 || tick === firstTick ? [] : [4, 4]);
      context.moveTo(padding.left, y);
      context.lineTo(width - padding.right, y);
      context.stroke();
      context.setLineDash([]);
      context.fillStyle = "#536781";
      context.textAlign = "right";
      context.fillText(`${value.toFixed(decimals)}°`, padding.left - 9, y);
    }

    const labelCount = duration ? Math.min(this.readings.length, clamp(Math.floor(chartWidth / 66) + 1, 2, 6)) : 1;
    const sameDay = duration < 86_400_000 && AXIS_DATE.format(firstTimestamp) === AXIS_DATE.format(lastTimestamp);
    const timeFormat = duration < 5 * 60_000 ? AXIS_TIME_SECONDS : AXIS_TIME;
    const axisFormat = this.period === "day" || sameDay ? timeFormat : AXIS_DATE;
    for (let index = 0; index < labelCount; index += 1) {
      const timestamp = firstTimestamp + (index / Math.max(1, labelCount - 1)) * duration;
      const x = timeToX(timestamp);
      const label = axisFormat.format(timestamp);
      context.fillStyle = "#536781";
      context.textAlign = labelCount > 1 && index === labelCount - 1 ? "right" : "center";
      context.fillText(label, x, height - 17);
    }

    if (this.hoverIndex !== null) {
      const hoverX = xAt(this.hoverIndex);
      context.beginPath();
      context.strokeStyle = "rgba(74, 93, 116, 0.3)";
      context.setLineDash([4, 4]);
      context.moveTo(hoverX, padding.top);
      context.lineTo(hoverX, height - padding.bottom);
      context.stroke();
      context.setLineDash([]);
    }

    AXES.forEach((axis) => {
      context.save();
      context.beginPath();
      context.strokeStyle = axis.color;
      context.lineWidth = 2;
      context.lineCap = "round";
      context.lineJoin = "round";
      this.readings.forEach((reading, index) => {
        const x = xAt(index);
        const y = yAt(reading[axis.key]);
        if (index === 0) {
          context.moveTo(x, y);
        } else {
          context.lineTo(x, y);
        }
      });
      context.stroke();

      if (this.readings.length === 1 || this.hoverIndex !== null) {
        const index = this.hoverIndex ?? 0;
        context.beginPath();
        context.fillStyle = "#fff";
        context.strokeStyle = axis.color;
        context.lineWidth = 2;
        context.arc(xAt(index), yAt(this.readings[index][axis.key]), 3.5, 0, Math.PI * 2);
        context.fill();
        context.stroke();
      }
      context.restore();
    });
  }

  handlePointerMove(event) {
    if (!this.metrics || !this.readings.length) {
      return;
    }
    const rect = this.canvas.getBoundingClientRect();
    const pointerX = event.clientX - rect.left;
    const relativeX = pointerX - this.metrics.padding.left;
    if (relativeX < 0 || relativeX > this.metrics.chartWidth) {
      this.clearHover();
      return;
    }
    const timestamp = this.metrics.firstTimestamp + relativeX / this.metrics.chartWidth * this.metrics.duration;
    const index = this.nearestReading(timestamp);
    this.hoverIndex = index;
    this.draw();
    this.showTooltip(index, pointerX, event.clientY - rect.top);
  }

  nearestReading(timestamp) {
    let first = 0;
    let last = this.readings.length - 1;
    while (first < last) {
      const mid = Math.floor((first + last) / 2);
      if (this.readings[mid].timestamp < timestamp) first = mid + 1;
      else last = mid;
    }
    // Pick the nearest actual sample even when several samples occupy a narrow part of the time axis.
    if (first > 0 && timestamp - this.readings[first - 1].timestamp <= this.readings[first].timestamp - timestamp) {
      return first - 1;
    }
    return first;
  }

  handleKeyboard(event) {
    if (!this.readings.length || !["ArrowLeft", "ArrowRight"].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const current = this.hoverIndex ?? this.readings.length - 1;
    this.hoverIndex = clamp(current + (event.key === "ArrowRight" ? 1 : -1), 0, this.readings.length - 1);
    this.draw();
    this.showTooltip(this.hoverIndex, this.metrics.xAt(this.hoverIndex), 45);
  }

  showTooltip(index, pointerX, pointerY) {
    if (!this.tooltip) {
      return;
    }
    const reading = this.readings[index];
    const heading = this.document.createElement("strong");
    heading.textContent = TOOLTIP_TIME.format(new Date(reading.timestamp));
    const fragment = this.document.createDocumentFragment();
    fragment.append(heading);
    AXES.forEach((axis) => {
      const row = this.document.createElement("span");
      const label = this.document.createElement("em");
      const swatch = this.document.createElement("i");
      const value = this.document.createElement("b");
      swatch.style.background = axis.color;
      label.append(swatch, this.document.createTextNode(axis.label));
      value.textContent = `${reading[axis.key].toFixed(2)}°`;
      row.append(label, value);
      fragment.append(row);
    });
    this.tooltip.replaceChildren(fragment);
    this.tooltip.classList.add("is-visible");
    const container = this.canvas.parentElement;
    const { offsetWidth: width, offsetHeight: height } = this.tooltip;
    const x = pointerX + this.canvas.offsetLeft;
    const y = pointerY + this.canvas.offsetTop;
    const left = x + width + 20 > container.clientWidth ? x - width - 12 : x + 12;
    const top = clamp(y - height / 2, 8, Math.max(8, container.clientHeight - height - 8));
    this.tooltip.style.left = `${clamp(left, 8, Math.max(8, container.clientWidth - width - 8))}px`;
    this.tooltip.style.top = `${top}px`;
  }

  clearHover() {
    if (this.hoverIndex !== null) {
      this.hoverIndex = null;
      this.draw();
    }
    this.hideTooltip();
  }

  hideTooltip() {
    this.tooltip?.classList.remove("is-visible");
  }

  showFallback(message) {
    this.canvas.style.visibility = "hidden";
    if (this.fallback) {
      this.fallback.textContent = message;
      this.fallback.hidden = false;
    }
  }

  hideFallback() {
    this.canvas.style.removeProperty("visibility");
    if (this.fallback) {
      this.fallback.hidden = true;
    }
  }

  destroy() {
    this.abortController.abort();
    this.resizeObserver?.disconnect();
    if (this.drawFrame !== null) {
      this.window.cancelAnimationFrame(this.drawFrame);
    }
  }
}
