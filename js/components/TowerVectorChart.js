import { CHART_CONSTANTS } from "../core/constants.js?v=20261220.7";

const COLORS = Object.freeze({
  x: "#176ff2",
  y: "#14833b",
  z: "#7b24d6",
  ideal: "#8c9aaa",
  grid: "#e2eaf3"
});

const VIEW = Object.freeze({
  defaultAzimuth: 325,
  keyboardStep: 5,
  buttonStep: 15,
  fullRotation: 360,
  dragRange: 180,
  groundDepth: 0.44,
  verticalScale: 1.55,
  negativeZLength: 0.18,
  directionGuideLength: 0.74,
  maximumTowerToGridScale: 1.65,
  defaultZoom: 1.4,
  minimumZoom: 0.7,
  maximumZoom: 1.5,
  zoomStep: 0.1
});

const GROUND_CORNERS = [
  { x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }
];
const AXES = [
  [{ x: 1.12 }, COLORS.x, "+X"],
  [{ x: -1.12 }, COLORS.x, "−X"],
  [{ y: 1.12 }, COLORS.y, "+Y"],
  [{ y: -1.12 }, COLORS.y, "−Y"],
  [{ z: -VIEW.negativeZLength }, COLORS.ideal, "−Z"],
  [{ z: 1 }, COLORS.ideal, "+Z"]
];

function viewModelSignature(viewModel) {
  return JSON.stringify([viewModel?.station?.id, viewModel?.latest?.timestamp, viewModel?.currentVector,
    viewModel?.baselineVector, viewModel?.relativeTiltDegrees,
    viewModel?.absoluteDirectionRadians, viewModel?.relativeDirectionInNode,
    viewModel?.latest?.averageSampleCount, viewModel?.readingStatus]);
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

function normalizeDegrees(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return VIEW.defaultAzimuth;
  }
  return ((number % VIEW.fullRotation) + VIEW.fullRotation) % VIEW.fullRotation;
}

function visualVector(vector) {
  const horizontal = Math.hypot(vector.x, vector.y);
  if (horizontal <= 1e-12) return vector;
  const tilt = Math.atan2(horizontal, vector.z) * (180 / Math.PI);
  const visual = toRadians(tilt <= 2 ? 4 * tilt : tilt < 10 ? 8 + (tilt - 2) * .25 : tilt);
  const factor = Math.sin(visual) / horizontal;
  return { x: factor * vector.x, y: factor * vector.y, z: Math.cos(visual) };
}

function statusColor(status) {
  if (status === "alert") {
    return "#d92e46";
  }
  if (status === "warning") {
    return "#e7860b";
  }
  return COLORS.z;
}

export class TowerVectorChart {
  constructor(documentRef = document, browserWindow = window) {
    this.document = documentRef;
    this.window = browserWindow;
    this.canvas = documentRef.getElementById("towerVectorCanvas");
    this.fallback = documentRef.getElementById("towerVectorFallback");
    this.viewModel = null;
    this.period = "day";
    this.renderSignature = "";
    this.viewAzimuthDegrees = VIEW.defaultAzimuth;
    this.zoomLevel = VIEW.defaultZoom;
    this.pointerDrag = null;
    this.pinch = null;
    this.drawFrame = null;
    this.resizeObserver = null;
    this.abortController = new this.window.AbortController();

    this.bindInteraction();
    this.observeSize();
  }

  listen(element, eventName, callback, options = {}) {
    element?.addEventListener(eventName, callback, {
      ...options,
      signal: this.abortController.signal
    });
  }

  bindInteraction() {
    this.listen(this.canvas, "pointerdown", (event) => this.startPointerDrag(event));
    this.listen(this.canvas, "pointermove", (event) => this.movePointerDrag(event));
    this.listen(this.canvas, "pointerup", (event) => this.endPointerDrag(event));
    this.listen(this.canvas, "pointercancel", (event) => this.endPointerDrag(event));
    this.listen(this.canvas, "lostpointercapture", () => this.clearPointerDrag());
    this.listen(this.canvas, "keydown", (event) => this.handleKeydown(event));
    this.listen(this.canvas, "wheel", (event) => this.handleWheel(event), { passive: false });
    this.listen(this.canvas, "touchstart", (event) => this.handlePinch(event), { passive: true });
    this.listen(this.canvas, "touchmove", (event) => this.handlePinch(event), { passive: true });
    this.listen(this.canvas, "touchend", () => { this.pinch = null; });
    this.listen(this.canvas, "touchcancel", () => { this.pinch = null; });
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

  render(viewModel, options = {}) {
    this.period = ["day", "month", "custom"].includes(options.period) ? options.period : "day";
    this.viewModel = viewModel;
    this.updateCanvasLabel();

    const nextSignature = `${this.period}|${viewModelSignature(viewModel)}`;
    if (nextSignature === this.renderSignature) {
      return;
    }
    this.renderSignature = nextSignature;
    this.requestDraw();
  }

  setViewAzimuth(value) {
    const nextValue = normalizeDegrees(value);
    if (Math.abs(nextValue - this.viewAzimuthDegrees) < 0.01) {
      return;
    }
    this.viewAzimuthDegrees = nextValue;
    this.updateCanvasLabel();
    this.requestDraw();
  }

  setZoom(value) {
    const nextValue = clamp(Number(value) || VIEW.defaultZoom, VIEW.minimumZoom, VIEW.maximumZoom);
    if (Math.abs(nextValue - this.zoomLevel) < 0.001) {
      return;
    }
    this.zoomLevel = nextValue;
    this.updateCanvasLabel();
    this.requestDraw();
  }

  changeZoom(delta) {
    this.setZoom(this.zoomLevel + delta);
  }

  resetView() {
    this.setViewAzimuth(VIEW.defaultAzimuth);
    this.setZoom(VIEW.defaultZoom);
  }

  updateCanvasLabel() {
    if (!this.canvas) {
      return;
    }
    const angle = Math.round(this.viewAzimuthDegrees) % VIEW.fullRotation;
    const relative = this.viewModel?.relativeTiltDegrees;
    const absolute = this.viewModel?.absoluteTiltDegrees;
    const orientation = Number.isFinite(relative) ? `Physical tilt ${relative.toFixed(2)} degrees.`
      : Number.isFinite(absolute) ? `Absolute tilt from +Z ${absolute.toFixed(2)} degrees.`
      : "Orientation unavailable.";
    const direction = `Absolute direction in Node axes: ${this.viewModel?.absoluteDirection ?? "Unavailable"}. Relative direction in baseline axes: ${this.viewModel?.relativeDirection ?? "Unavailable"}.`;
    const zoom = Math.round(this.zoomLevel * 100);
    this.canvas.setAttribute(
      "aria-label",
      `Interactive three-axis orientation for the selected ${this.period} period. ${orientation} ${direction} View ${angle} degrees around Z. Zoom ${zoom} percent.`
    );
  }

  startPointerDrag(event) {
    if (!this.viewModel?.currentVector || event.button !== 0 || event.isPrimary === false) {
      return;
    }
    this.pointerDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      degreesPerPixel: VIEW.dragRange / Math.max(1, this.canvas.clientWidth),
      startAzimuth: this.viewAzimuthDegrees
    };
    this.canvas.classList.add("is-dragging");
    this.canvas.focus({ preventScroll: true });
    try {
      this.canvas.setPointerCapture?.(event.pointerId);
    } catch (error) {
      this.window.console.debug("Pointer capture is unavailable for the orientation chart.", error);
    }
    event.preventDefault();
  }

  movePointerDrag(event) {
    if (!this.pointerDrag || event.pointerId !== this.pointerDrag.pointerId) {
      return;
    }
    const deltaDegrees = (event.clientX - this.pointerDrag.startX) * this.pointerDrag.degreesPerPixel;
    this.setViewAzimuth(this.pointerDrag.startAzimuth + deltaDegrees);
    event.preventDefault();
  }

  endPointerDrag(event) {
    if (!this.pointerDrag || event.pointerId !== this.pointerDrag.pointerId) {
      return;
    }
    try {
      if (this.canvas.hasPointerCapture?.(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
    } catch (error) {
      this.window.console.debug("Pointer capture could not be released.", error);
    }
    this.clearPointerDrag();
  }

  clearPointerDrag() {
    this.pointerDrag = null;
    this.canvas?.classList.remove("is-dragging");
  }

  handlePinch(event) {
    if (!this.viewModel?.currentVector || event.targetTouches.length !== 2) {
      this.pinch = null;
      return;
    }
    const [first, second] = event.targetTouches;
    const distance = Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY));
    if (event.type === "touchstart" || !this.pinch) {
      this.clearPointerDrag();
      this.pinch = { distance, zoom: this.zoomLevel };
      return;
    }
    this.setZoom(this.pinch.zoom * distance / this.pinch.distance);
  }

  handleKeydown(event) {
    if (!this.viewModel?.currentVector) return;
    const changes = {
      ArrowLeft: -VIEW.keyboardStep,
      ArrowRight: VIEW.keyboardStep,
      PageDown: -VIEW.buttonStep,
      PageUp: VIEW.buttonStep
    };
    if (Object.prototype.hasOwnProperty.call(changes, event.key)) {
      this.setViewAzimuth(this.viewAzimuthDegrees + changes[event.key]);
      event.preventDefault();
      return;
    }
    if (event.key === "+" || event.key === "=" || event.key === "-") {
      this.changeZoom(event.key === "-" ? -VIEW.zoomStep : VIEW.zoomStep);
      event.preventDefault();
    } else if (event.key === "Home") {
      this.resetView();
      event.preventDefault();
    }
  }

  handleWheel(event) {
    if (!this.viewModel?.currentVector || !Number.isFinite(event.deltaY) || event.deltaY === 0) {
      return;
    }
    const direction = event.deltaY < 0 ? 1 : -1;
    this.changeZoom(direction * VIEW.zoomStep);
    event.preventDefault();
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
    if (!this.viewModel?.currentVector) {
      this.showFallback("No verified X/Y orientation in this period.");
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
      const context = this.canvas.getContext("2d");
      if (!context) {
        this.showFallback("3-axis rendering is unavailable in this browser.");
        return;
      }
      this.hideFallback();
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, rect.width, rect.height);
      this.drawScene(context, rect.width, rect.height);
    } catch (error) {
      this.window.console.error("Tower 3-axis chart failed to render.", error);
      this.showFallback("The 3-axis orientation could not be rendered. Numeric values remain available.");
    }
  }

  drawScene(context, width, height) {
    const { currentVector, baselineVector, absoluteDirectionRadians, relativeDirectionInNode, readingStatus } = this.viewModel;
    const actual = visualVector(currentVector);
    const baseline = baselineVector && visualVector(baselineVector);
    const guideLength = VIEW.directionGuideLength;
    const relativeGuide = relativeDirectionInNode && {
      x: relativeDirectionInNode.x * guideLength,
      y: relativeDirectionInNode.y * guideLength,
      z: relativeDirectionInNode.z * guideLength
    };
    const { origin, project, projectGround } = this.fitScene(width, height, actual, baseline, relativeGuide);

    this.drawGroundGrid(context, projectGround);
    this.drawCompass(context, projectGround);
    for (const [endpoint, color, label] of AXES) {
      const end = endpoint.z === undefined ? projectGround(endpoint) : project(endpoint);
      this.drawAxis(context, origin, end, color, label);
    }
    const actualEnd = project(actual);
    if (baseline) this.drawBaseline(context, origin, project(baseline), actualEnd, width);

    const vectorColor = statusColor(readingStatus);
    if (relativeGuide) {
      this.drawDirectionGuide(context, origin, project(relativeGuide), "Relative direction", vectorColor, width, height);
    } else if (!baseline && Number.isFinite(absoluteDirectionRadians)) {
      const directionEnd = projectGround({
        x: Math.cos(absoluteDirectionRadians) * guideLength,
        y: Math.sin(absoluteDirectionRadians) * guideLength
      });
      this.drawDirectionGuide(context, origin, directionEnd, "Absolute direction", vectorColor, width, height);
    }
    if (Number.isFinite(absoluteDirectionRadians)) {
      const groundEnd = project({ x: actual.x, y: actual.y });
      this.drawProjection(context, origin, groundEnd, actualEnd, vectorColor);
    }
    this.drawTowerVector(context, origin, actualEnd, vectorColor);
    this.drawTiltTag(context, width, height, actualEnd, vectorColor);

    context.save();
    context.fillStyle = "#526174";
    context.beginPath();
    context.arc(origin.x, origin.y, 6, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#ffffff";
    context.lineWidth = 2;
    context.stroke();
    context.restore();
  }

  fitScene(width, height, actual, baseline, relativeGuide) {
    // Orbit bounds keep scale and origin fixed as the user rotates the view.
    const groundExtent = Math.SQRT2;
    const gridDepth = groundExtent * VIEW.groundDepth;
    let towerTop = VIEW.verticalScale;
    let towerBottom = VIEW.negativeZLength * VIEW.verticalScale;
    let towerRadius = 0;
    for (const vector of [actual, baseline, relativeGuide].filter(Boolean)) {
      const center = -vector.z * VIEW.verticalScale;
      const horizontal = Math.hypot(vector.x, vector.y);
      const depth = horizontal * VIEW.groundDepth;
      towerTop = Math.max(towerTop, depth - center);
      towerBottom = Math.max(towerBottom, depth + center);
      towerRadius = Math.max(towerRadius, horizontal);
    }

    const halfWidth = width / 2 - Math.min(28, width / 4);
    const plotHeight = height - 2 * Math.min(24, height / 4);
    const gridFit = Math.min(
      halfWidth / groundExtent,
      plotHeight / (Math.max(towerTop, gridDepth) + Math.max(towerBottom, gridDepth))
    );
    const gridHalfHeight = gridFit * gridDepth;
    // The reference grid can represent a smaller footprint so the tower can use the available height.
    const towerFit = Math.min(
      gridFit * VIEW.maximumTowerToGridScale,
      halfWidth / towerRadius,
      plotHeight / (towerTop + towerBottom),
      (plotHeight - gridHalfHeight) / Math.max(towerTop, towerBottom)
    );
    const zoom = this.zoomLevel / VIEW.maximumZoom;
    const top = Math.max(towerTop * towerFit, gridHalfHeight);
    const bottom = Math.max(towerBottom * towerFit, gridHalfHeight);
    const origin = { x: width / 2, y: (height + (top - bottom) * zoom) / 2 };
    const towerScale = towerFit * zoom;
    return {
      origin,
      project: this.createProjector(origin, towerScale, VIEW.verticalScale * towerScale),
      projectGround: this.createProjector(origin, gridFit * zoom, 0)
    };
  }

  createProjector(origin, groundScale, verticalScale) {
    const camera = toRadians(this.viewAzimuthDegrees);
    const sine = Math.sin(camera);
    const cosine = Math.cos(camera);
    return ({ x = 0, y = 0, z = 0 }) => ({
      x: origin.x + ((-sine * x) + (cosine * y)) * groundScale,
      y: origin.y + ((cosine * x) + (sine * y)) * groundScale * VIEW.groundDepth - (z * verticalScale)
    });
  }

  drawGroundGrid(context, project) {
    const corners = GROUND_CORNERS.map(project);
    context.save();
    context.fillStyle = "rgba(242, 247, 253, 0.62)";
    context.beginPath();
    corners.forEach((point, index) => {
      if (index === 0) {
        context.moveTo(point.x, point.y);
      } else {
        context.lineTo(point.x, point.y);
      }
    });
    context.closePath();
    context.fill();

    context.strokeStyle = COLORS.grid;
    context.lineWidth = 1;
    for (let index = -4; index <= 4; index += 1) {
      const position = index / 4;
      const xStart = project({ x: -1, y: position });
      const xEnd = project({ x: 1, y: position });
      const yStart = project({ x: position, y: -1 });
      const yEnd = project({ x: position, y: 1 });
      context.beginPath();
      context.moveTo(xStart.x, xStart.y);
      context.lineTo(xEnd.x, xEnd.y);
      context.stroke();
      context.beginPath();
      context.moveTo(yStart.x, yStart.y);
      context.lineTo(yEnd.x, yEnd.y);
      context.stroke();
    }
    context.restore();
  }

  drawCompass(context, project) {
    context.save();
    context.strokeStyle = "#ccd9e8";
    context.lineWidth = 1.2;
    context.setLineDash([3, 4]);
    context.beginPath();
    for (let index = 0; index <= 64; index += 1) {
      const angle = (index / 64) * Math.PI * 2;
      const point = project({ x: Math.cos(angle) * 0.93, y: Math.sin(angle) * 0.93 });
      if (index === 0) {
        context.moveTo(point.x, point.y);
      } else {
        context.lineTo(point.x, point.y);
      }
    }
    context.stroke();
    context.restore();
  }

  drawBaseline(context, origin, idealEnd, actualEnd, width) {
    context.save();
    context.strokeStyle = COLORS.ideal;
    context.fillStyle = COLORS.ideal;
    context.lineWidth = 1.6;
    context.setLineDash([6, 6]);
    context.beginPath();
    context.moveTo(origin.x, origin.y);
    context.lineTo(idealEnd.x, idealEnd.y);
    context.stroke();
    context.setLineDash([]);
    context.beginPath();
    context.arc(idealEnd.x, idealEnd.y, 3.5, 0, Math.PI * 2);
    context.fill();
    context.font = '700 10px Inter, "Segoe UI", sans-serif';
    context.textAlign = "left";
    const label = "Initial reference";
    const preferredX = Math.abs(idealEnd.y - actualEnd.y) < 22 ? Math.max(idealEnd.x + 8, actualEnd.x + 12) : idealEnd.x + 8;
    const labelX = clamp(preferredX, 4, Math.max(4, width - context.measureText(label).width - 4));
    context.fillText(label, labelX, idealEnd.y + 15);
    context.restore();
  }

  drawAxis(context, start, end, color, label) {
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const headSize = 7;
    const isVertical = Math.abs(end.x - start.x) < 8;
    context.save();
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = 1.7;
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.lineTo(end.x, end.y);
    context.stroke();
    context.beginPath();
    context.moveTo(end.x, end.y);
    context.lineTo(end.x - Math.cos(angle - 0.5) * headSize, end.y - Math.sin(angle - 0.5) * headSize);
    context.lineTo(end.x - Math.cos(angle + 0.5) * headSize, end.y - Math.sin(angle + 0.5) * headSize);
    context.closePath();
    context.fill();
    context.font = '800 11px Inter, "Segoe UI", sans-serif';
    context.textAlign = isVertical ? "center" : (end.x >= start.x ? "left" : "right");
    context.fillText(
      label,
      end.x + (isVertical ? 0 : (end.x >= start.x ? 7 : -7)),
      end.y + (end.y < start.y ? -7 : 12)
    );
    context.restore();
  }

  drawDirectionGuide(context, origin, directionEnd, label, color, width, height) {
    const angle = Math.atan2(directionEnd.y - origin.y, directionEnd.x - origin.x);
    context.save();
    context.strokeStyle = `${color}9c`;
    context.fillStyle = color;
    context.lineWidth = 1.5;
    context.setLineDash([5, 4]);
    context.beginPath();
    context.moveTo(origin.x, origin.y);
    context.lineTo(directionEnd.x, directionEnd.y);
    context.stroke();
    context.setLineDash([]);
    context.beginPath();
    context.moveTo(directionEnd.x, directionEnd.y);
    context.lineTo(directionEnd.x - Math.cos(angle - 0.48) * 7, directionEnd.y - Math.sin(angle - 0.48) * 7);
    context.lineTo(directionEnd.x - Math.cos(angle + 0.48) * 7, directionEnd.y - Math.sin(angle + 0.48) * 7);
    context.closePath();
    context.fill();
    context.font = '700 9px Inter, "Segoe UI", sans-serif';
    context.textAlign = "left";
    const labelWidth = context.measureText(label).width;
    const preferredX = directionEnd.x >= origin.x ? directionEnd.x + 7 : directionEnd.x - labelWidth - 7;
    const labelY = directionEnd.y >= origin.y && directionEnd.y + 13 < height - 4
      ? directionEnd.y + 13 : Math.max(12, directionEnd.y - 7);
    context.fillText(label, clamp(preferredX, 4, Math.max(4, width - labelWidth - 4)), labelY);
    context.restore();
  }

  drawProjection(context, origin, groundEnd, actualEnd, color) {
    context.save();
    context.strokeStyle = `${color}82`;
    context.lineWidth = 1.2;
    context.setLineDash([5, 5]);
    context.beginPath();
    context.moveTo(origin.x, origin.y);
    context.lineTo(groundEnd.x, groundEnd.y);
    context.lineTo(actualEnd.x, actualEnd.y);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = `${color}b8`;
    context.beginPath();
    context.arc(groundEnd.x, groundEnd.y, 3.5, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  drawTowerVector(context, origin, actualEnd, color) {
    const gradient = context.createLinearGradient(origin.x, origin.y, actualEnd.x, actualEnd.y);
    gradient.addColorStop(0, `${color}bf`);
    gradient.addColorStop(1, color);
    context.save();
    context.strokeStyle = `${color}24`;
    context.lineWidth = 11;
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(origin.x, origin.y);
    context.lineTo(actualEnd.x, actualEnd.y);
    context.stroke();
    context.strokeStyle = gradient;
    context.lineWidth = 5;
    context.shadowColor = `${color}55`;
    context.shadowBlur = 10;
    context.beginPath();
    context.moveTo(origin.x, origin.y);
    context.lineTo(actualEnd.x, actualEnd.y);
    context.stroke();
    context.shadowBlur = 0;
    context.fillStyle = "#ffffff";
    context.beginPath();
    context.arc(actualEnd.x, actualEnd.y, 7, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = color;
    context.lineWidth = 4;
    context.stroke();
    context.restore();
  }

  drawTiltTag(context, width, height, actualEnd, color) {
    const { relativeTiltDegrees, absoluteTiltDegrees, latest } = this.viewModel;
    const tiltLabel = latest?.averageSampleCount ? "Avg tilt" : "Physical tilt";
    const text = Number.isFinite(relativeTiltDegrees)
      ? `${tiltLabel} ${relativeTiltDegrees.toFixed(2)}°`
      : `From +Z ${absoluteTiltDegrees.toFixed(2)}°`;
    context.save();
    context.font = '800 10px Inter, "Segoe UI", sans-serif';
    const tagWidth = Math.ceil(context.measureText(text).width) + 16;
    const tagHeight = 23;
    const preferredX = actualEnd.x <= width * 0.55
      ? actualEnd.x - tagWidth - 10
      : actualEnd.x + 10;
    const x = clamp(preferredX, 5, width - tagWidth - 5);
    const y = clamp(actualEnd.y - 12, 5, Math.max(5, height - tagHeight - 5));
    context.fillStyle = "rgba(255, 255, 255, 0.94)";
    context.strokeStyle = `${color}65`;
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(x, y, tagWidth, tagHeight, 7);
    context.fill();
    context.stroke();
    context.fillStyle = color;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(text, x + tagWidth / 2, y + tagHeight / 2 + 0.5);
    context.restore();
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
    this.clearPointerDrag();
    if (this.drawFrame !== null) {
      this.window.cancelAnimationFrame(this.drawFrame);
    }
  }
}
