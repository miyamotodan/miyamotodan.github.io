// === VARIABILI GLOBALI ===
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const crosshair = document.getElementById('crosshair');
const touchIndicator = document.getElementById('touch-indicator');
const segmentsList = document.getElementById('segments-list');
const zoomLevel = document.getElementById('zoom-level');
const currentMeasurement = document.getElementById('current-measurement');
const segmentsStatus = document.getElementById('segments-status');
const segmentsCount = document.getElementById('segments-count');

// Debug logging
const DEBUG_MODE = true; // Imposta a false per nascondere il pulsante debug
let debugLog = [];
const MAX_DEBUG_ENTRIES = 1000; // Aumentato per vedere più storia

let img = new Image();
let points = [];
let segments = [];
let selectedSegment = null;
let isDragging = false;
let scaleFactor = 1;
let zoomFactor = 1;
let imgX = 0;
let imgY = 0;
let centerX = 0;
let centerY = 0;
let panX = 0;
let panY = 0;

// Touch gesture variables
let touches = [];
let initialDistance = 0;
let initialZoom = 1;
// let lastTouchTime = 0; // Rimossa: ora si usa lastClickTime centralizzato
let panStartX = 0;
let panStartY = 0;
let isPanning = false;
let isMultiTouch = false;

// UI State
let panelOpen = false;
let segmentCounter = 1;

// Drawing mode
let drawingMode = 'segment'; // 'select', 'segment', 'rectangle', 'continuous', or 'circle'
let previewPoint = null; // Per l'anteprima del rettangolo/segmento/cerchio
let showPreview = true; // Flag per attivare/disattivare l'anteprima
let snapPreviewPoint = null; // Punto di snap visualizzato in anteprima
let showSegments = true; // Flag per mostrare/nascondere i segmenti

// Theme
let currentTheme = 'dark'; // 'light', 'dark', 'contrast'

// DPI
let dpr = window.devicePixelRatio || 1;

// Rotazione immagine
let imageRotation = 0; // gradi 0-360

// Studio dei valori (vista filtrata dell'immagine, solo visiva)
let valueView = 'original'; // 'original' | 'gray' | 'levels'
let valueLastView = 'gray'; // ultima vista di studio scelta (per il toggle in barra)
let valueLevels = 4; // 2-7
let valueThreshold = 0.5; // soglia del notan (solo con 2 livelli)
let valueBlurPct = 0; // sfocatura in % della diagonale (0-5)
let valueAutoContrast = false;
let valueCanvas = null; // canvas nascosto con il risultato in cache
let valueLevelIndex = null; // indice di livello per pixel (solo vista 'levels')
let valueScale = 1; // larghezza di valueCanvas / larghezza dell'immagine
let valueDirty = true; // la cache va ricalcolata
let valueRebuildTimer = null;
let valueMarker = null; // {x, y} in coordinate immagine: punto letto in modalità Valore (non salvato)
let valuePixelCtx = null; // contesto di un canvas 1x1 per leggere un pixel dell'originale

// Grid
let gridEnabled = false;
let gridType = 'thirds';
let gridCustomCols = 4;
let gridCustomRows = 4;
let gridOpacity = 0.4;
let gridColor = '#ffffff';

// RAF throttle
let rafPending = false;
function scheduleRedraw() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => { drawCanvas(); rafPending = false; });
}

// === UNDO / REDO ===
// Strategia "save after": saveState() si chiama DOPO ogni operazione.
// history[0] = stato iniziale (da loadImage), history[N] = dopo N operazioni.
// undo: index--, restore history[index]
// redo: index++, restore history[index]
const MAX_HISTORY = 60;
let history = [];
let historyIndex = -1;

// Timer per debounce zoom-rotella e rotazione-slider (operazioni continue)
let _debounceSaveTimer = null;

function captureState() {
    return {
        segments: JSON.parse(JSON.stringify(segments)),
        selectedId: selectedSegment ? selectedSegment.id : null,
        imageRotation,
        zoomFactor,
        panX,
        panY
    };
}

// Salva lo stato corrente (dopo l'operazione). Annulla eventuali debounce pendenti.
function saveState() {
    clearTimeout(_debounceSaveTimer);
    _debounceSaveTimer = null;
    history = history.slice(0, historyIndex + 1);
    history.push(captureState());
    if (history.length > MAX_HISTORY) history.shift();
    else historyIndex++;
    updateUndoRedoButtons();
}

// Versione debounced per operazioni continue (wheel, slider rotazione).
// Salva l'ultimo stato dopo ms millisecondi di inattività.
function saveStateDebounced(ms) {
    clearTimeout(_debounceSaveTimer);
    _debounceSaveTimer = setTimeout(() => saveState(), ms);
}

function restoreState(snapshot) {
    segments = JSON.parse(JSON.stringify(snapshot.segments));
    imageRotation = snapshot.imageRotation;
    zoomFactor = snapshot.zoomFactor;
    panX = snapshot.panX;
    panY = snapshot.panY;
    imgX = centerX + panX;
    imgY = centerY + panY;
    selectedSegment = snapshot.selectedId !== null
        ? segments.find(s => s.id === snapshot.selectedId) || null
        : null;
    const rotSlider = document.getElementById('rotation-slider');
    const rotInput = document.getElementById('rotation-input');
    if (rotSlider) rotSlider.value = imageRotation;
    if (rotInput) rotInput.value = imageRotation;
    updateZoomLevel();
    updateSegmentsList();
    updateMeasurement();
    drawCanvas();
}

function undo() {
    clearTimeout(_debounceSaveTimer);
    _debounceSaveTimer = null;
    if (historyIndex <= 0) return;
    historyIndex--;
    restoreState(history[historyIndex]);
    updateUndoRedoButtons();
}

function redo() {
    clearTimeout(_debounceSaveTimer);
    _debounceSaveTimer = null;
    if (historyIndex >= history.length - 1) return;
    historyIndex++;
    restoreState(history[historyIndex]);
    updateUndoRedoButtons();
}

function updateUndoRedoButtons() {
    const undoBtn = document.getElementById('undo-btn');
    const redoBtn = document.getElementById('redo-btn');
    if (undoBtn) undoBtn.disabled = historyIndex <= 0;
    if (redoBtn) redoBtn.disabled = historyIndex >= history.length - 1;
}

// Feedback system
let feedbackShown = false; // Flag per tracciare se il modal è già stato mostrato in questa sessione
const FEEDBACK_TRIGGER_COUNT = 3; // Numero di segmenti dopo cui mostrare il modal

// === COSTANTI CONFIGURAZIONE GRAFICA ===
// NOTA: Queste dimensioni sono FISSE e indipendenti dallo zoom
// Vengono divise per zoomFactor durante il rendering per compensare ctx.scale()
const SEGMENT_LINE_WIDTH = 2;           // Spessore segmento normale (fisso sullo schermo)
const SEGMENT_SELECTED_LINE_WIDTH = 3;  // Spessore segmento selezionato (fisso sullo schermo)
const PREVIEW_LINE_WIDTH = 3;           // Spessore anteprima (fisso sullo schermo)
const CONTROL_POINT_RADIUS = 4;         // Raggio punto controllo normale (fisso sullo schermo)
const CONTROL_POINT_SELECTED_RADIUS = 6; // Raggio punto controllo selezionato (fisso sullo schermo)
const CONTROL_POINT_TEMP_RADIUS = 5;    // Raggio punti temporanei (fisso sullo schermo)
const LABEL_FONT_SIZE = 12;             // Dimensione font etichette (fisso sullo schermo)
const SNAP_DISTANCE = 20;               // Distanza massima per snap agli endpoint (in pixel schermo)
const SEGMENT_SELECT_DISTANCE = 15;     // Distanza massima per selezione segmento

// === FUNZIONI CORE ===
function loadImage(event) {
    const file = event.target.files[0];
    if (!file) return;
    
    if (img.src && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    img.src = URL.createObjectURL(file);

    img.onload = function() {
        invalidateValueCanvas();
        clearValueMarker();
        resizeCanvas();
        points = [];
        selectedSegment = null;
        zoomFactor = 1;
        imageRotation = 0;
        const rs = document.getElementById('rotation-slider');
        const ri = document.getElementById('rotation-input');
        if (rs) rs.value = 0;
        if (ri) ri.value = 0;

        // Ripristina segmenti salvati (solo al primo caricamento immagine)
        const wasEmpty = segments.length === 0;
        if (wasEmpty) {
            loadStateFromStorage();
        }

        drawCanvas();
        updateSegmentsList();
        // Resetta history e salva stato iniziale
        history = [];
        historyIndex = -1;
        saveState();
        updateUndoRedoButtons();
        const hint = segments.length > 0 && wasEmpty ? ` (${segments.length} segmenti ripristinati)` : '';
        showToast(`Immagine caricata con successo${hint}`, 'success');
    };
}

function resizeCanvas() {
    const container = document.querySelector('.canvas-container');
    const containerRect = container.getBoundingClientRect();
    
    // Il canvas occupa sempre tutto lo spazio disponibile nel container
    let canvasWidth, canvasHeight;
    
    if (window.innerWidth >= 768 && window.matchMedia("(orientation: landscape)").matches) {
        // Tablet landscape: massimizza lo spazio orizzontale
        canvasWidth = containerRect.width - 20;
        canvasHeight = containerRect.height - 20;
    } else if (window.innerWidth >= 768) {
        // Tablet portrait
        canvasWidth = containerRect.width - 30;
        canvasHeight = containerRect.height - 30;
    } else {
        // Mobile
        canvasWidth = Math.min(containerRect.width - 40, window.innerWidth - 40);
        canvasHeight = Math.min(containerRect.height - 40, window.innerHeight - 140);
    }
    
    // Imposta sempre le dimensioni del canvas al massimo disponibile
    dpr = 1; // DPR fisso a 1 per evitare distorsioni delle proporzioni con max-width/max-height CSS
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    
    // Calcola il fattore di scala per centrare l'immagine nel canvas
    if (img.width && img.height) {
        const widthRatio = canvasWidth / img.width;
        const heightRatio = canvasHeight / img.height;
        scaleFactor = Math.min(widthRatio, heightRatio);
        
        // Calcola l'offset di centraggio
        centerX = (canvasWidth - img.width * scaleFactor) / 2;
        centerY = (canvasHeight - img.height * scaleFactor) / 2;
        
        // Reset pan when resizing
        panX = 0;
        panY = 0;
        
        // Posizione finale dell'immagine
        imgX = centerX + panX;
        imgY = centerY + panY;
    } else {
        scaleFactor = 1;
        centerX = 0;
        centerY = 0;
        panX = 0;
        panY = 0;
        imgX = 0;
        imgY = 0;
    }
}

// === STUDIO DEI VALORI ===
function invalidateValueCanvas() {
    valueDirty = true;
}

// Ricostruisce (solo se serve) il canvas filtrato. Restituisce true se è pronto da disegnare.
function ensureValueCanvas() {
    if (valueView === 'original' || !img.complete || !img.width || !img.height) return false;
    if (!valueDirty && valueCanvas) return true;

    const size = ValueStudy.fitSize(img.width, img.height);
    const work = document.createElement('canvas');
    work.width = size.width;
    work.height = size.height;
    const wctx = work.getContext('2d', { willReadFrequently: true });
    wctx.drawImage(img, 0, 0, size.width, size.height);
    const source = wctx.getImageData(0, 0, size.width, size.height);

    const result = ValueStudy.processValueImage(source.data, size.width, size.height, {
        mode: valueView,
        levels: valueLevels,
        threshold: valueThreshold,
        blurPercent: valueBlurPct,
        autoContrast: valueAutoContrast
    });
    wctx.putImageData(new ImageData(result.rgba, size.width, size.height), 0, 0);

    valueCanvas = work;
    valueLevelIndex = result.levelIndex;
    valueScale = size.width / img.width;
    valueDirty = false;
    return true;
}

// Ricalcolo con debounce (100 ms) per i cursori
function scheduleValueRebuild() {
    invalidateValueCanvas();
    clearTimeout(valueRebuildTimer);
    valueRebuildTimer = setTimeout(drawCanvas, 100);
}

// === LETTURA DEL VALORE (modalità 'value') ===
// Legge un solo pixel dell'originale con un canvas 1x1: evita un canvas grande quanto la foto
// (iOS Safari limita i canvas a ~16 MP e oltre il limite restituirebbe pixel trasparenti)
function readOriginalPixel(px, py) {
    if (!valuePixelCtx) {
        const c = document.createElement('canvas');
        c.width = 1;
        c.height = 1;
        valuePixelCtx = c.getContext('2d', { willReadFrequently: true });
        valuePixelCtx.imageSmoothingEnabled = false;
    }
    valuePixelCtx.clearRect(0, 0, 1, 1);
    valuePixelCtx.drawImage(img, px, py, 1, 1, 0, 0, 1, 1);
    return valuePixelCtx.getImageData(0, 0, 1, 1).data;
}

function clearValueMarker() {
    valueMarker = null;
    const el = document.getElementById('value-reading');
    if (el) el.textContent = '';
}

// x, y in coordinate immagine. Restituisce true se il punto è dentro l'immagine.
function readValueAt(x, y) {
    if (!img.complete || !img.width || x < 0 || y < 0 || x >= img.width || y >= img.height) {
        clearValueMarker();
        return false;
    }
    const data = readOriginalPixel(Math.floor(x), Math.floor(y));
    const value = ValueStudy.valueAt(data, 1, 1, 0, 0);
    let text = `Valore: ${Math.round(value * 100)}%`;

    // Il livello è quello del pixel mostrato nella vista Livelli (sfocatura e auto-contrasto inclusi)
    if (valueView === 'levels' && ensureValueCanvas() && valueLevelIndex) {
        const lx = Math.min(valueCanvas.width - 1, Math.floor(x * valueScale));
        const ly = Math.min(valueCanvas.height - 1, Math.floor(y * valueScale));
        text += ` · livello ${valueLevelIndex[ly * valueCanvas.width + lx] + 1}/${valueLevels}`;
    }

    valueMarker = { x, y };
    const el = document.getElementById('value-reading');
    if (el) el.textContent = text;
    return true;
}

function drawValueMarker() {
    if (!valueMarker) return;
    const cx = valueMarker.x * scaleFactor + imgX;
    const cy = valueMarker.y * scaleFactor + imgY;
    const r = 7 / zoomFactor;
    ctx.save();
    ctx.lineWidth = 3 / zoomFactor;
    ctx.strokeStyle = '#000';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 1.5 / zoomFactor;
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
}

// La soglia ha senso solo con 2 livelli (notan) nella vista Livelli
function syncValueThresholdVisibility() {
    document.getElementById('value-threshold-wrap')?.classList.toggle('d-none', !(valueView === 'levels' && valueLevels === 2));
}

function setValueView(view) {
    valueView = view;
    if (view !== 'original') valueLastView = view;
    const radio = document.getElementById('value-view-' + view);
    if (radio) radio.checked = true;
    document.getElementById('toggle-values')?.classList.toggle('active', view !== 'original');
    syncValueThresholdVisibility();
    invalidateValueCanvas();
    drawCanvas();
}

function drawCanvas() {
    if (!img.complete) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(zoomFactor, zoomFactor);

    // Applica rotazione al contesto: immagine e segmenti ruotano insieme
    if (imageRotation !== 0 && img.width && img.height) {
        const cx = imgX + (img.width * scaleFactor) / 2;
        const cy = imgY + (img.height * scaleFactor) / 2;
        ctx.translate(cx, cy);
        ctx.rotate(imageRotation * Math.PI / 180);
        ctx.translate(-cx, -cy);
    }

    // Disegna l'immagine (ruota con il contesto)
    if (img.width && img.height) {
        // Vista valori: stesso rettangolo dell'originale, così segmenti e griglia restano allineati
        const source = ensureValueCanvas() ? valueCanvas : img;
        ctx.drawImage(source, imgX, imgY, img.width * scaleFactor, img.height * scaleFactor);
    }

    // Griglia: sopra l'immagine, sotto i segmenti, fissa (senza rotazione)
    // Esce temporaneamente dal contesto ruotato ripristinando solo lo zoom
    ctx.save();
    ctx.setTransform(zoomFactor, 0, 0, zoomFactor, 0, 0);
    drawGrid();
    ctx.restore();

    // Disegna tutti i segmenti solo se showSegments è true
    if (showSegments) {
        segments.forEach(segment => {
            if (segment.type === 'circle') {
                drawCircle(segment);
            } else {
                drawSegment(segment);
            }
        });

        // Disegna i punti temporanei se ci sono
        if (points.length > 0) {
            drawTemporaryPoints();
        }

        // Disegna anteprima se attiva e c'è un punto iniziale
        if (showPreview && points.length === 1 && previewPoint) {
            if (drawingMode === 'segment' || drawingMode === 'continuous') {
                drawSegmentPreview();
            } else if (drawingMode === 'rectangle') {
                drawRectanglePreview();
            } else if (drawingMode === 'circle') {
                drawCirclePreview();
            }
        }

        // Disegna indicatore di snap se presente
        if (snapPreviewPoint) {
            drawSnapIndicator(snapPreviewPoint);
        }
    }

    // Marcatore della modalità Valore (dentro il contesto ruotato, sopra i segmenti)
    drawValueMarker();

    ctx.restore();
    updateZoomLevel();
}

function drawSegment(segment) {
    let startX, startY, endX, endY;

    if (img.width && img.height && scaleFactor !== 1) {
        // Con immagine: applica scale factor e offset
        startX = (segment.start.x * scaleFactor) + imgX;
        startY = (segment.start.y * scaleFactor) + imgY;
        endX = (segment.end.x * scaleFactor) + imgX;
        endY = (segment.end.y * scaleFactor) + imgY;
    } else {
        // Senza immagine: applica solo offset
        startX = segment.start.x + imgX;
        startY = segment.start.y + imgY;
        endX = segment.end.x + imgX;
        endY = segment.end.y + imgY;
    }

    // Usa colori CSS variabili dal tema
    const segmentColor = getComputedStyle(document.documentElement).getPropertyValue(
        segment === selectedSegment ? '--segment-selected-alpha' : '--segment-color-alpha'
    ).trim();

    // Linea principale - DIMENSIONE FISSA compensata per zoom
    ctx.strokeStyle = segmentColor;
    ctx.lineWidth = (segment === selectedSegment ? SEGMENT_SELECTED_LINE_WIDTH : SEGMENT_LINE_WIDTH) / zoomFactor;
    ctx.lineCap = 'round';

    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.stroke();


    // Punti di controllo e etichetta: solo se selezionato
    if (segment === selectedSegment) {
        drawControlPoint(startX, startY, true);
        drawControlPoint(endX, endY, true);
        drawMeasurementLabel(segment, startX, startY, endX, endY);
    }
}

function drawControlPoint(x, y, isSelected) {
    const pointColor = getComputedStyle(document.documentElement).getPropertyValue(
        isSelected ? '--segment-selected-alpha' : '--segment-color-alpha'
    ).trim();

    ctx.fillStyle = pointColor;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 2 / zoomFactor; // Spessore fisso

    ctx.beginPath();
    // Raggio fisso compensato per zoom
    const radius = (isSelected ? CONTROL_POINT_SELECTED_RADIUS : CONTROL_POINT_RADIUS) / zoomFactor;
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
}

function drawTemporaryPoints() {
    const tempColor = getComputedStyle(document.documentElement).getPropertyValue('--temp-point-color').trim();

    points.forEach(point => {
        let x, y;

        if (img.width && img.height && scaleFactor !== 1) {
            // Con immagine: applica scale factor e offset
            x = (point.x * scaleFactor) + imgX;
            y = (point.y * scaleFactor) + imgY;
        } else {
            // Senza immagine: applica solo offset
            x = point.x + imgX;
            y = point.y + imgY;
        }

        ctx.fillStyle = tempColor;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = 2 / zoomFactor; // Spessore fisso

        ctx.beginPath();
        const radius = CONTROL_POINT_TEMP_RADIUS / zoomFactor; // Raggio fisso
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
    });
}

function drawSegmentPreview() {
    if (!points[0] || !previewPoint) return;

    const previewColor = getComputedStyle(document.documentElement).getPropertyValue('--preview-color-alpha').trim();

    // Converti coordinate in coordinate canvas
    let x1, y1, x2, y2;
    if (img.width && img.height && scaleFactor !== 1) {
        x1 = (points[0].x * scaleFactor) + imgX;
        y1 = (points[0].y * scaleFactor) + imgY;
        x2 = (previewPoint.x * scaleFactor) + imgX;
        y2 = (previewPoint.y * scaleFactor) + imgY;
    } else {
        x1 = points[0].x + imgX;
        y1 = points[0].y + imgY;
        x2 = previewPoint.x + imgX;
        y2 = previewPoint.y + imgY;
    }

    // Disegna segmento semi-trasparente con linea tratteggiata - DIMENSIONE FISSA
    ctx.strokeStyle = previewColor;
    ctx.lineWidth = PREVIEW_LINE_WIDTH / zoomFactor; // Spessore fisso
    ctx.setLineDash([8 / zoomFactor, 4 / zoomFactor]); // Pattern tratteggio fisso

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.setLineDash([]);

    // Disegna la label con la misura dell'anteprima
    drawPreviewMeasurementLabel(points[0], previewPoint, x1, y1, x2, y2);
}

function drawRectanglePreview() {
    if (!points[0] || !previewPoint) return;

    const previewStroke = getComputedStyle(document.documentElement).getPropertyValue('--preview-color-alpha').trim();
    const previewFill = getComputedStyle(document.documentElement).getPropertyValue('--preview-fill-alpha').trim();

    // Calcola i vertici del rettangolo
    const minX = Math.min(points[0].x, previewPoint.x);
    const maxX = Math.max(points[0].x, previewPoint.x);
    const minY = Math.min(points[0].y, previewPoint.y);
    const maxY = Math.max(points[0].y, previewPoint.y);

    // I 4 vertici del rettangolo in coordinate immagine
    const topLeft = { x: minX, y: minY };
    const topRight = { x: maxX, y: minY };
    const bottomRight = { x: maxX, y: maxY };
    const bottomLeft = { x: minX, y: maxY };

    // Converti in coordinate canvas
    let x1, y1, x2, y2;
    if (img.width && img.height && scaleFactor !== 1) {
        x1 = (minX * scaleFactor) + imgX;
        y1 = (minY * scaleFactor) + imgY;
        x2 = (maxX * scaleFactor) + imgX;
        y2 = (maxY * scaleFactor) + imgY;
    } else {
        x1 = minX + imgX;
        y1 = minY + imgY;
        x2 = maxX + imgX;
        y2 = maxY + imgY;
    }

    // Disegna rettangolo semi-trasparente - DIMENSIONE FISSA
    ctx.strokeStyle = previewStroke;
    ctx.fillStyle = previewFill;
    ctx.lineWidth = PREVIEW_LINE_WIDTH / zoomFactor; // Spessore fisso
    ctx.setLineDash([8 / zoomFactor, 4 / zoomFactor]); // Pattern tratteggio fisso

    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    ctx.fillRect(x1, y1, x2 - x1, y2 - y1);

    ctx.setLineDash([]);

    // Disegna le label con le misure dei 4 lati
    // Calcola coordinate canvas per tutti i vertici
    let canvasTopLeft, canvasTopRight, canvasBottomRight, canvasBottomLeft;
    if (img.width && img.height && scaleFactor !== 1) {
        canvasTopLeft = { x: (topLeft.x * scaleFactor) + imgX, y: (topLeft.y * scaleFactor) + imgY };
        canvasTopRight = { x: (topRight.x * scaleFactor) + imgX, y: (topRight.y * scaleFactor) + imgY };
        canvasBottomRight = { x: (bottomRight.x * scaleFactor) + imgX, y: (bottomRight.y * scaleFactor) + imgY };
        canvasBottomLeft = { x: (bottomLeft.x * scaleFactor) + imgX, y: (bottomLeft.y * scaleFactor) + imgY };
    } else {
        canvasTopLeft = { x: topLeft.x + imgX, y: topLeft.y + imgY };
        canvasTopRight = { x: topRight.x + imgX, y: topRight.y + imgY };
        canvasBottomRight = { x: bottomRight.x + imgX, y: bottomRight.y + imgY };
        canvasBottomLeft = { x: bottomLeft.x + imgX, y: bottomLeft.y + imgY };
    }

    // Lato superiore
    drawPreviewMeasurementLabel(topLeft, topRight, canvasTopLeft.x, canvasTopLeft.y, canvasTopRight.x, canvasTopRight.y);
    // Lato destro
    drawPreviewMeasurementLabel(topRight, bottomRight, canvasTopRight.x, canvasTopRight.y, canvasBottomRight.x, canvasBottomRight.y);
    // Lato inferiore
    drawPreviewMeasurementLabel(bottomRight, bottomLeft, canvasBottomRight.x, canvasBottomRight.y, canvasBottomLeft.x, canvasBottomLeft.y);
    // Lato sinistro
    drawPreviewMeasurementLabel(bottomLeft, topLeft, canvasBottomLeft.x, canvasBottomLeft.y, canvasTopLeft.x, canvasTopLeft.y);
}

function drawCircle(circle) {
    const radius = getPixelDistance(circle.center, circle.radiusPoint);

    // Converti coordinate del centro
    let centerX, centerY, radiusPointX, radiusPointY;
    if (img.width && img.height && scaleFactor !== 1) {
        centerX = (circle.center.x * scaleFactor) + imgX;
        centerY = (circle.center.y * scaleFactor) + imgY;
        radiusPointX = (circle.radiusPoint.x * scaleFactor) + imgX;
        radiusPointY = (circle.radiusPoint.y * scaleFactor) + imgY;
    } else {
        centerX = circle.center.x + imgX;
        centerY = circle.center.y + imgY;
        radiusPointX = circle.radiusPoint.x + imgX;
        radiusPointY = circle.radiusPoint.y + imgY;
    }

    const scaledRadius = radius * scaleFactor;

    // Usa colori CSS variabili dal tema
    const segmentColor = getComputedStyle(document.documentElement).getPropertyValue(
        circle === selectedSegment ? '--segment-selected-alpha' : '--segment-color-alpha'
    ).trim();

    // Disegna il cerchio - DIMENSIONE FISSA compensata per zoom
    ctx.strokeStyle = segmentColor;
    ctx.lineWidth = (circle === selectedSegment ? SEGMENT_SELECTED_LINE_WIDTH : SEGMENT_LINE_WIDTH) / zoomFactor;
    ctx.lineCap = 'round';

    ctx.beginPath();
    ctx.arc(centerX, centerY, scaledRadius, 0, 2 * Math.PI);
    ctx.stroke();

    // Disegna linea del raggio (dal centro al punto sul bordo)
    if (circle === selectedSegment) {
        ctx.strokeStyle = segmentColor;
        ctx.lineWidth = SEGMENT_LINE_WIDTH / zoomFactor;
        ctx.beginPath();
        ctx.moveTo(centerX, centerY);
        ctx.lineTo(radiusPointX, radiusPointY);
        ctx.stroke();
    }


    // Punti di controllo e etichetta: solo se selezionato
    if (circle === selectedSegment) {
        drawControlPoint(centerX, centerY, true);
        drawControlPoint(radiusPointX, radiusPointY, true);
        drawCircleMeasurementLabel(circle, centerX, centerY, radiusPointX, radiusPointY);
    }
}

function drawCirclePreview() {
    if (!points[0] || !previewPoint) return;

    const radius = getPixelDistance(points[0], previewPoint);
    const previewColor = getComputedStyle(document.documentElement).getPropertyValue('--preview-color-alpha').trim();

    // Converti coordinate del centro
    let centerX, centerY, radiusPointX, radiusPointY;
    if (img.width && img.height && scaleFactor !== 1) {
        centerX = (points[0].x * scaleFactor) + imgX;
        centerY = (points[0].y * scaleFactor) + imgY;
        radiusPointX = (previewPoint.x * scaleFactor) + imgX;
        radiusPointY = (previewPoint.y * scaleFactor) + imgY;
    } else {
        centerX = points[0].x + imgX;
        centerY = points[0].y + imgY;
        radiusPointX = previewPoint.x + imgX;
        radiusPointY = previewPoint.y + imgY;
    }

    const scaledRadius = radius * scaleFactor;

    // Disegna cerchio semi-trasparente con linea tratteggiata - DIMENSIONE FISSA
    ctx.strokeStyle = previewColor;
    ctx.lineWidth = PREVIEW_LINE_WIDTH / zoomFactor;
    ctx.setLineDash([8 / zoomFactor, 4 / zoomFactor]);

    ctx.beginPath();
    ctx.arc(centerX, centerY, scaledRadius, 0, 2 * Math.PI);
    ctx.stroke();

    // Disegna linea del raggio (dal centro al punto sul bordo)
    ctx.beginPath();
    ctx.moveTo(centerX, centerY);
    ctx.lineTo(radiusPointX, radiusPointY);
    ctx.stroke();

    ctx.setLineDash([]);

    // Disegna la label con le misure (raggio e diametro)
    drawCirclePreviewMeasurementLabel(points[0], previewPoint, centerX, centerY, radiusPointX, radiusPointY);
}

function drawSnapIndicator(point) {
    // Converti coordinate in coordinate canvas
    let x, y;
    if (img.width && img.height && scaleFactor !== 1) {
        x = (point.x * scaleFactor) + imgX;
        y = (point.y * scaleFactor) + imgY;
    } else {
        x = point.x + imgX;
        y = point.y + imgY;
    }

    // Disegna un cerchio pulsante per indicare lo snap - DIMENSIONE FISSA
    const snapColor = getComputedStyle(document.documentElement).getPropertyValue('--segment-selected-alpha').trim();

    ctx.strokeStyle = snapColor;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 3 / zoomFactor; // Spessore fisso

    // Cerchio esterno - dimensione fissa
    ctx.beginPath();
    ctx.arc(x, y, 10 / zoomFactor, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.fill();

    // Cerchio interno - dimensione fissa
    ctx.fillStyle = snapColor;
    ctx.beginPath();
    ctx.arc(x, y, 4 / zoomFactor, 0, 2 * Math.PI);
    ctx.fill();
}

function drawHorizontalLabel(labelX, labelY, text, bg, textColor) {
    const t = ctx.getTransform();
    const sx = t.a * labelX + t.c * labelY + t.e;
    const sy = t.b * labelX + t.d * labelY + t.f;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = `bold ${LABEL_FONT_SIZE}px Arial`;
    const textWidth = ctx.measureText(text).width;
    const padding = 6;
    const boxHeight = 20;
    ctx.fillStyle = bg;
    ctx.fillRect(sx - textWidth / 2 - padding, sy - boxHeight * 0.8, textWidth + padding * 2, boxHeight);
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.fillText(text, sx, sy - 2);
    ctx.restore();
}

function drawMeasurementLabel(segment, startX, startY, endX, endY) {
    const labelBg = getComputedStyle(document.documentElement).getPropertyValue('--label-bg').trim();
    const labelText = getComputedStyle(document.documentElement).getPropertyValue('--label-text').trim();

    const realDistance = calculateDistance(segment.start, segment.end);

    const midX = (startX + endX) / 2;
    const midY = (startY + endY) / 2;

    const dx = endX - startX;
    const dy = endY - startY;
    const length = Math.sqrt(dx * dx + dy * dy);
    const fixedOffset = 20 / zoomFactor;
    const offsetX = (-dy / length) * fixedOffset;
    const offsetY = (dx / length) * fixedOffset;

    const labelX = midX + offsetX;
    const labelY = midY + offsetY;

    drawHorizontalLabel(labelX, labelY, `${realDistance} mm`, labelBg, labelText);
}

function drawPreviewMeasurementLabel(point1, point2, startX, startY, endX, endY) {
    const labelBg = getComputedStyle(document.documentElement).getPropertyValue('--preview-color-alpha').trim();
    const labelText = getComputedStyle(document.documentElement).getPropertyValue('--label-text').trim();

    const realDistance = calculateDistance(point1, point2);

    const midX = (startX + endX) / 2;
    const midY = (startY + endY) / 2;

    const dx = endX - startX;
    const dy = endY - startY;
    const length = Math.sqrt(dx * dx + dy * dy);

    if (length < 1) return;

    const fixedOffset = 20 / zoomFactor;
    const offsetX = (-dy / length) * fixedOffset;
    const offsetY = (dx / length) * fixedOffset;

    const labelX = midX + offsetX;
    const labelY = midY + offsetY;

    drawHorizontalLabel(labelX, labelY, `${realDistance} mm`, labelBg, labelText);
}

function drawCircleMeasurementLabel(circle, centerX, centerY, radiusPointX, radiusPointY) {
    const labelBg = getComputedStyle(document.documentElement).getPropertyValue('--label-bg').trim();
    const labelText = getComputedStyle(document.documentElement).getPropertyValue('--label-text').trim();

    // Calcola raggio e diametro
    const radiusReal = calculateDistance(circle.center, circle.radiusPoint);
    const diameterReal = (parseFloat(radiusReal) * 2).toFixed(2);

    // Posiziona la label lungo la linea del raggio, a metà strada
    const midX = (centerX + radiusPointX) / 2;
    const midY = (centerY + radiusPointY) / 2;

    // Calcola offset perpendicolare per non sovrapporre la linea
    const dx = radiusPointX - centerX;
    const dy = radiusPointY - centerY;
    const length = Math.sqrt(dx * dx + dy * dy);

    if (length < 1) return;

    const fixedOffset = 15 / zoomFactor;
    const offsetX = (-dy / length) * fixedOffset;
    const offsetY = (dx / length) * fixedOffset;

    const labelX = midX + offsetX;
    const labelY = midY + offsetY;

    // Font size fisso compensato per zoom
    const fontSize = LABEL_FONT_SIZE / zoomFactor;
    ctx.font = `bold ${fontSize}px Arial`;

    // Testo con raggio e diametro
    const text = `r: ${radiusReal}mm | ø: ${diameterReal}mm`;
    const textWidth = ctx.measureText(text).width;
    const padding = 6 / zoomFactor;
    const boxHeight = 20 / zoomFactor;

    // Sfondo dell'etichetta
    ctx.fillStyle = labelBg;
    ctx.fillRect(labelX - textWidth/2 - padding, labelY - boxHeight * 0.8, textWidth + padding * 2, boxHeight);

    // Testo
    ctx.fillStyle = labelText;
    ctx.textAlign = 'center';
    ctx.fillText(text, labelX, labelY - 2 / zoomFactor);
}

function drawCirclePreviewMeasurementLabel(center, radiusPoint, centerX, centerY, radiusPointX, radiusPointY) {
    const labelBg = getComputedStyle(document.documentElement).getPropertyValue('--preview-color-alpha').trim();
    const labelText = getComputedStyle(document.documentElement).getPropertyValue('--label-text').trim();

    // Calcola raggio e diametro in tempo reale
    const radiusReal = calculateDistance(center, radiusPoint);
    const diameterReal = (parseFloat(radiusReal) * 2).toFixed(2);

    // Posiziona la label lungo la linea del raggio, a metà strada
    const midX = (centerX + radiusPointX) / 2;
    const midY = (centerY + radiusPointY) / 2;

    // Calcola offset perpendicolare per non sovrapporre la linea
    const dx = radiusPointX - centerX;
    const dy = radiusPointY - centerY;
    const length = Math.sqrt(dx * dx + dy * dy);

    if (length < 1) return;

    const fixedOffset = 15 / zoomFactor;
    const offsetX = (-dy / length) * fixedOffset;
    const offsetY = (dx / length) * fixedOffset;

    const labelX = midX + offsetX;
    const labelY = midY + offsetY;

    const text = `r: ${radiusReal}mm | ø: ${diameterReal}mm`;
    drawHorizontalLabel(labelX, labelY, text, labelBg, labelText);
}

// === GESTIONE EVENTI TOUCH E CLICK ===
canvas.addEventListener('click', handleCanvasClick);
canvas.addEventListener('dblclick', handleDoubleClick);
canvas.addEventListener('touchstart', handleTouchStart, { passive: false });
canvas.addEventListener('touchmove', handleTouchMove, { passive: false });
canvas.addEventListener('touchend', handleTouchEnd, { passive: false });

// Pointer events per supporto pennino/stylus
canvas.addEventListener('pointermove', handlePointerMove, { passive: false });

// Mouse events per desktop pan
canvas.addEventListener('mousedown', handleMouseDown);
canvas.addEventListener('mousemove', handleMouseMove);
canvas.addEventListener('mouseup', handleMouseUp);
canvas.addEventListener('mouseleave', handleMouseUp);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// Variabili per mouse pan
let isMousePanning = false;
let mouseStartX = 0;
let mouseStartY = 0;

// Variabili per drag & drop punti
let isDraggingPoint = false;
let draggedSegment = null;
let draggedPointType = null; // 'start' o 'end'

// Variabile per prevenire eventi duplicati
let lastClickTime = 0;
let lastDoubleClickTime = 0;
let clickCooldown = 100; // ms
let lastTouchEndTime = 0; // Per bloccare eventi mouse dopo touch
let pendingSegmentTimer = null; // Timer per differire la creazione del segmento

// Funzione centralizzata per gestire tutti i click/tap
function handlePointCreation(clientX, clientY) {
    const currentTime = Date.now();

    addDebugLog('HANDLE_POINT', `mode=${drawingMode}, points.length=${points.length}, lastClickTime=${currentTime - lastClickTime}ms ago`);

    // Prevenire eventi duplicati
    if (currentTime - lastClickTime < clickCooldown) {
        addDebugLog('POINT_BLOCKED', `duplicato (${currentTime - lastClickTime}ms < ${clickCooldown}ms)`);
        return false;
    }
    lastClickTime = currentTime;

    // Verifica condizioni di blocco
    if (isMultiTouch || isPanning || isMousePanning) {
        addDebugLog('POINT_BLOCKED', `gesture attiva: multiTouch=${isMultiTouch}, panning=${isPanning}, mousePan=${isMousePanning}`);
        return false;
    }

    const coords = getCanvasCoordinates(clientX, clientY);
    showTouchFeedback(clientX, clientY);

    // MODALITÀ VALORE: legge la luminosità del punto, non crea segmenti
    if (drawingMode === 'value') {
        readValueAt(coords.x, coords.y);
        drawCanvas();
        return true;
    }

    // MODALITÀ SELECT: solo selezione, nessun disegno
    if (drawingMode === 'select') {
        addDebugLog('SELECT_MODE', 'tentativo selezione segmento');
        if (selectSegment(coords.x, coords.y)) {
            addDebugLog('SEGMENT_SELECTED', 'segmento selezionato');
            drawCanvas();
            updateSegmentsList();
        } else {
            // Click su vuoto: deseleziona
            selectedSegment = null;
            updateMeasurement();
            drawCanvas();
            updateSegmentsList();
            addDebugLog('DESELECT', 'segmento deselezionato');
        }
        return true;
    }

    // MODALITÀ DISEGNO: logica combinata come prima

    // 1. Se c'è un disegno in corso (primo punto già piazzato), PRIORITÀ AL DISEGNO
    if (points.length > 0) {
        addDebugLog('CLOSING_SEGMENT', `points[0]=(${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}) clickPos=(${coords.x.toFixed(1)},${coords.y.toFixed(1)})`);

        // Se c'è uno snapPreviewPoint attivo, usalo direttamente
        if (snapPreviewPoint) {
            addDebugLog('SNAP_FOUND', `chiusura con preview snap (${snapPreviewPoint.x.toFixed(1)}, ${snapPreviewPoint.y.toFixed(1)})`);
            addPoint(snapPreviewPoint.x, snapPreviewPoint.y);
            showToast('Punto agganciato all\'endpoint', 'success');
            snapPreviewPoint = null; // Reset
        } else {
            // Nessuno snap nel preview, prova a cercarlo
            const snapPoint = findNearestEndpoint(coords.x, coords.y);
            if (snapPoint) {
                // Snap trovato! Usa il punto esatto dell'endpoint
                addDebugLog('SNAP_FOUND', `chiusura segmento su endpoint (${snapPoint.x.toFixed(1)}, ${snapPoint.y.toFixed(1)})`);
                addPoint(snapPoint.x, snapPoint.y);
                showToast('Punto agganciato all\'endpoint', 'success');
            } else {
                // Nessuno snap, usa coordinate normali
                addDebugLog('POINT_ADDED', `normale (${coords.x.toFixed(1)}, ${coords.y.toFixed(1)})`);
                addPoint(coords.x, coords.y);
            }
        }
        return true;
    }

    // 2. Nessun disegno in corso: prima prova lo snap per iniziare da un endpoint
    const snapPoint = findNearestEndpoint(coords.x, coords.y);
    if (snapPoint) {
        // Inizia un nuovo disegno da un endpoint esistente
        addDebugLog('SNAP_FOUND', `inizio segmento da endpoint (${snapPoint.x.toFixed(1)}, ${snapPoint.y.toFixed(1)})`);
        addPoint(snapPoint.x, snapPoint.y);
        showToast('Punto agganciato all\'endpoint', 'success');
        return true;
    }

    // 3. Nessuno snap in modalità disegno: crea nuovo punto (NON selezionare)
    addDebugLog('POINT_ADDED', `nuovo (${coords.x.toFixed(1)}, ${coords.y.toFixed(1)})`);
    addPoint(coords.x, coords.y);
    return true; // Evento gestito
}

function handleMouseDown(event) {
    if (event.button === 2) { // Right click per pan
        event.preventDefault();
        isMousePanning = true;
        mouseStartX = event.clientX;
        mouseStartY = event.clientY;
        canvas.style.cursor = 'move';
    } else if (event.button === 0 && drawingMode === 'select') { // Left click in select mode
        event.preventDefault();
        const coords = getCanvasCoordinates(event.clientX, event.clientY);
        const nearestPoint = findNearestPoint(coords.x, coords.y);

        if (nearestPoint) {
            isDraggingPoint = true;
            draggedSegment = nearestPoint.segment;
            draggedPointType = nearestPoint.pointType;
            selectedSegment = draggedSegment;
            canvas.style.cursor = 'grabbing';
            updateMeasurement();
            updateSegmentsList();
            drawCanvas();
        }
    }
}

function handlePointerMove(event) {
    // Gestisce pennino e touch stylus
    if (event.pointerType === 'pen' || event.pointerType === 'touch') {
        if (showPreview && points.length === 1 && !isPanning && !isMousePanning) {
            event.preventDefault();
            const coords = getCanvasCoordinates(event.clientX, event.clientY);
            previewPoint = coords;

            // Cerca snap agli endpoint
            const snapPoint = findNearestEndpoint(coords.x, coords.y);
            snapPreviewPoint = snapPoint;

            scheduleRedraw();
        }
    }
}

function handleMouseMove(event) {
    if (isDraggingPoint) {
        // Drag del punto in modalità selezione
        event.preventDefault();
        const coords = getCanvasCoordinates(event.clientX, event.clientY);

        if (draggedSegment && draggedPointType) {
            // Aggiorna la posizione del punto trascinato
            if (draggedSegment.type === 'circle') {
                // Per i cerchi
                if (draggedPointType === 'center') {
                    // Sposta l'intero cerchio mantenendo il raggio costante
                    const deltaX = coords.x - draggedSegment.center.x;
                    const deltaY = coords.y - draggedSegment.center.y;

                    draggedSegment.center.x = coords.x;
                    draggedSegment.center.y = coords.y;
                    draggedSegment.radiusPoint.x += deltaX;
                    draggedSegment.radiusPoint.y += deltaY;
                } else if (draggedPointType === 'radiusPoint') {
                    // Modifica solo il raggio
                    draggedSegment.radiusPoint.x = coords.x;
                    draggedSegment.radiusPoint.y = coords.y;
                }
            } else {
                // Per i segmenti
                let targetPoint = draggedPointType === 'start' ? draggedSegment.start : draggedSegment.end;
                
                // Controlla snap agli altri punti
                const snapPoint = findNearestEndpoint(coords.x, coords.y, targetPoint);
                if (snapPoint) {
                    coords.x = snapPoint.x;
                    coords.y = snapPoint.y;
                }
                
                targetPoint.x = coords.x;
                targetPoint.y = coords.y;
            }

            updateMeasurement();
            updateSegmentsList();
            scheduleRedraw();
        }
    } else if (isMousePanning) {
        event.preventDefault();
        const deltaX = event.clientX - mouseStartX;
        const deltaY = event.clientY - mouseStartY;

        panX += deltaX / zoomFactor;
        panY += deltaY / zoomFactor;

        imgX = centerX + panX;
        imgY = centerY + panY;

        mouseStartX = event.clientX;
        mouseStartY = event.clientY;
        scheduleRedraw();
    } else if (showPreview && points.length === 1) {
        // Aggiorna l'anteprima (segmento o rettangolo)
        const coords = getCanvasCoordinates(event.clientX, event.clientY);
        previewPoint = coords;

        // Cerca snap agli endpoint
        const snapPoint = findNearestEndpoint(coords.x, coords.y);
        snapPreviewPoint = snapPoint;

        scheduleRedraw();
    } else if (drawingMode === 'select') {
        // In modalità selezione, mostra cursore appropriato quando si passa su un punto
        const coords = getCanvasCoordinates(event.clientX, event.clientY);
        const nearestPoint = findNearestPoint(coords.x, coords.y);

        if (nearestPoint) {
            canvas.style.cursor = 'grab';
        } else {
            canvas.style.cursor = 'crosshair';
        }
    } else if (drawingMode === 'value') {
        // Modalità Valore: nessun snap agli endpoint
        if (snapPreviewPoint) {
            snapPreviewPoint = null;
            scheduleRedraw();
        }
    } else {
        // Anche senza disegno in corso, mostra snap indicator
        const coords = getCanvasCoordinates(event.clientX, event.clientY);
        const snapPoint = findNearestEndpoint(coords.x, coords.y);

        if (snapPoint !== snapPreviewPoint) {
            snapPreviewPoint = snapPoint;
            scheduleRedraw();
        }
    }
}

function handleMouseUp() {
    if (isDraggingPoint) {
        isDraggingPoint = false;
        draggedSegment = null;
        draggedPointType = null;
        canvas.style.cursor = 'crosshair';
        saveState();
        showToast('Punto spostato', 'success');
    }
    if (isMousePanning) {
        isMousePanning = false;
        canvas.style.cursor = 'crosshair';
    }
}

function handleCanvasClick(event) {
    event.preventDefault();

    // Non gestire il click se abbiamo appena finito un drag
    if (isDraggingPoint) {
        return;
    }

    const currentTime = Date.now();
    const timeSinceTouchEnd = currentTime - lastTouchEndTime;
    const timeSinceDoubleClick = currentTime - lastDoubleClickTime;

    addDebugLog('CLICK', `timeSinceTouchEnd=${timeSinceTouchEnd}ms, timeSinceDoubleClick=${timeSinceDoubleClick}ms, points.length=${points.length}`);

    // Su tablet con pennino, previeni eventi mouse duplicati dopo touch
    // Se è passato meno di 500ms dall'ultimo touchEnd, ignora il click
    if (timeSinceTouchEnd < 500) {
        addDebugLog('CLICK_IGNORED', `troppo vicino a touchEnd (${timeSinceTouchEnd}ms)`);
        return;
    }

    // Previeni eventi click duplicati dopo dblclick
    // Se è passato meno di 300ms dall'ultimo dblclick, ignora il click
    if (timeSinceDoubleClick < 300) {
        addDebugLog('CLICK_IGNORED', `troppo vicino a dblclick (${timeSinceDoubleClick}ms)`);
        return;
    }

    handlePointCreation(event.clientX, event.clientY);
}

function handleTouchStart(event) {
    event.preventDefault();
    const currentTime = Date.now();
    touches = Array.from(event.touches);

    if (touches.length === 1) {
        // Single touch
        const touch = touches[0];
        const coords = getCanvasCoordinates(touch.clientX, touch.clientY);

        // Check for double tap (disabilitato in modalità selezione e durante disegno in corso per evitare reset zoom accidentale con pennino)
        if (currentTime - lastClickTime < 300 && drawingMode !== 'select' && points.length === 0) {
            handleDoubleTap();
            return;
        }

        panStartX = touch.clientX;
        panStartY = touch.clientY;

        // In modalità selezione, controlla se si sta toccando un punto per il drag
        if (drawingMode === 'select') {
            const nearestPoint = findNearestPoint(coords.x, coords.y);

            if (nearestPoint) {
                isDraggingPoint = true;
                draggedSegment = nearestPoint.segment;
                draggedPointType = nearestPoint.pointType;
                selectedSegment = draggedSegment;
                updateMeasurement();
                updateSegmentsList();
                drawCanvas();
                return; // Non iniziare il pan
            }

            // Check if touching a segment (solo in modalità select)
            if (selectSegment(coords.x, coords.y)) {
                drawCanvas();
                updateSegmentsList();
            }
        }

    } else if (touches.length === 2) {
        // Multi-touch for zoom
        isMultiTouch = true;
        initialDistance = getDistance(touches[0], touches[1]);
        initialZoom = zoomFactor;
    }

    // lastTouchTime = currentTime; // Non necessario, gestito da handlePointCreation
}

function handleTouchMove(event) {
    event.preventDefault();

    if (DEBUG_MODE && points.length > 0) {
        addDebugLog('TOUCH_MOVE', `touches=${event.touches.length}, points.length=${points.length}`);
    }

    if (event.touches.length === 1 && !isMultiTouch) {
        const touch = event.touches[0];

        // Se stiamo trascinando un punto, aggiorna la sua posizione
        if (isDraggingPoint && draggedSegment && draggedPointType) {
            const coords = getCanvasCoordinates(touch.clientX, touch.clientY);

            if (draggedSegment.type === 'circle') {
                // Per i cerchi
                if (draggedPointType === 'center') {
                    // Sposta l'intero cerchio mantenendo il raggio costante
                    const deltaX = coords.x - draggedSegment.center.x;
                    const deltaY = coords.y - draggedSegment.center.y;

                    draggedSegment.center.x = coords.x;
                    draggedSegment.center.y = coords.y;
                    draggedSegment.radiusPoint.x += deltaX;
                    draggedSegment.radiusPoint.y += deltaY;
                } else if (draggedPointType === 'radiusPoint') {
                    // Modifica solo il raggio
                    draggedSegment.radiusPoint.x = coords.x;
                    draggedSegment.radiusPoint.y = coords.y;
                }
            } else {
                // Per i segmenti
                let targetPoint = draggedPointType === 'start' ? draggedSegment.start : draggedSegment.end;
                
                // Controlla snap agli altri punti
                const snapPoint = findNearestEndpoint(coords.x, coords.y, targetPoint);
                if (snapPoint) {
                    coords.x = snapPoint.x;
                    coords.y = snapPoint.y;
                }
                
                targetPoint.x = coords.x;
                targetPoint.y = coords.y;
            }

            updateMeasurement();
            updateSegmentsList();
            scheduleRedraw();
            return; // Non fare pan durante il drag
        }

        const deltaX = touch.clientX - panStartX;
        const deltaY = touch.clientY - panStartY;

        // SOGLIA PIÙ ALTA: Se c'è un disegno in corso, richiedi movimento significativo per attivare pan
        const panThreshold = points.length > 0 ? 15 : 5;

        if (Math.abs(deltaX) > panThreshold || Math.abs(deltaY) > panThreshold) {
            // Single touch pan
            isPanning = true;
            panX += deltaX / zoomFactor;
            panY += deltaY / zoomFactor;

            imgX = centerX + panX;
            imgY = centerY + panY;

            panStartX = touch.clientX;
            panStartY = touch.clientY;
            scheduleRedraw();
        } else if (showPreview && points.length === 1 && !isPanning) {
            // Aggiorna l'anteprima (segmento o rettangolo) durante il movimento
            const coords = getCanvasCoordinates(touch.clientX, touch.clientY);
            previewPoint = coords;

            // Cerca snap agli endpoint
            const snapPoint = findNearestEndpoint(coords.x, coords.y);
            snapPreviewPoint = snapPoint;

            scheduleRedraw();
        }
    } else if (event.touches.length === 2) {
        // Pinch to zoom
        const distance = getDistance(event.touches[0], event.touches[1]);
        const scale = distance / initialDistance;
        zoomFactor = Math.max(0.5, Math.min(5, initialZoom * scale));
        adjustPanForZoom(zoomFactor);
        scheduleRedraw();
    }
}

function handleTouchEnd(event) {
    event.preventDefault();

    addDebugLog('TOUCH_END', `touches.length=${event.touches.length}, isPanning=${isPanning}, isMultiTouch=${isMultiTouch}, isDragging=${isDraggingPoint}`);

    if (event.touches.length === 0) {
        // All fingers lifted

        // Se stavamo trascinando un punto, termina il drag
        if (isDraggingPoint) {
            isDraggingPoint = false;
            draggedSegment = null;
            draggedPointType = null;
            saveState();
            showToast('Punto spostato', 'success');
        } else if (!isPanning && !isMultiTouch && touches.length === 1) {
            // Single tap without pan
            const currentTime = Date.now();
            if (currentTime - lastDoubleClickTime < 300) {
                addDebugLog('TOUCH_TAP_IGNORED', `double tap recente (${currentTime - lastDoubleClickTime}ms)`);
            } else {
                const touch = touches[0];
                addDebugLog('TOUCH_TAP', `calling handlePointCreation, points.length=${points.length}`);
                handlePointCreation(touch.clientX, touch.clientY);
            }
        } else {
            addDebugLog('TOUCH_END_NO_ACTION', `isPanning=${isPanning}, isMultiTouch=${isMultiTouch}, touches.length=${touches.length}`);
        }

        isPanning = false;
        isMultiTouch = false;

        // Aggiorna timestamp per bloccare eventi mouse successivi
        lastTouchEndTime = Date.now();
    }

    touches = Array.from(event.touches);
}

function handleDoubleTap() {
    lastDoubleClickTime = Date.now(); // Usa la stessa variabile per semplicità
    // Double tap to reset zoom and cancel current drawing
    let actionTaken = false;
    
    // Cancel any pending segment creation
    if (pendingSegmentTimer) {
        clearTimeout(pendingSegmentTimer);
        pendingSegmentTimer = null;
        addDebugLog('PENDING_SEGMENT_CANCELLED', 'creazione segmento pendente annullata dal double tap');
        actionTaken = true;
    }
    
    // First, cancel any current drawing in progress
    if (points.length > 0) {
        points = [];
        previewPoint = null;
        snapPreviewPoint = null;
        addDebugLog('DRAWING_CANCELLED', 'disegno in corso annullato dal double tap');
        actionTaken = true;
    }
    
    resetView();
    
    if (actionTaken) {
        // No toast for silent cancellation
    } else {
        showToast('Zoom reimpostato', 'info');
    }
}

function handleDoubleClick(event) {
    event.preventDefault();
    // Se siamo su tablet con pennino, il double-tap è già gestito da handleTouchStart — evita doppio reset
    if (Date.now() - lastTouchEndTime < 500) return;
    lastDoubleClickTime = Date.now();
    // Double click to reset zoom and cancel current drawing
    let actionTaken = false;
    
    // Cancel any pending segment creation
    if (pendingSegmentTimer) {
        clearTimeout(pendingSegmentTimer);
        pendingSegmentTimer = null;
        addDebugLog('PENDING_SEGMENT_CANCELLED', 'creazione segmento pendente annullata dal doppio click');
        actionTaken = true;
    }
    
    // First, cancel any current drawing in progress
    if (points.length > 0) {
        points = [];
        previewPoint = null;
        snapPreviewPoint = null;
        addDebugLog('DRAWING_CANCELLED', 'disegno in corso annullato dal doppio click');
        actionTaken = true;
    }
    
    resetView();
    
    if (actionTaken) {
        // No toast for silent cancellation
    } else {
        showToast('Zoom reimpostato', 'info');
    }
}

function getCanvasCoordinates(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    
    // 1. Coordinate relative al canvas con compensazione per CSS scaling
    const rawCanvasX = clientX - rect.left;
    const rawCanvasY = clientY - rect.top;
    
    // Applica il fattore di scala per convertire da coordinate CSS a coordinate canvas reali
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const canvasX = rawCanvasX * scaleX;
    const canvasY = rawCanvasY * scaleY;
    
    // 2. Converti in coordinate del sistema logico (annulla zoomFactor)
    let logicalX = canvasX / zoomFactor;
    let logicalY = canvasY / zoomFactor;

    // 2b. Applica la rotazione inversa per ricondurre il click allo spazio ruotato dell'immagine
    if (imageRotation !== 0 && img.width && img.height) {
        const cx = imgX + (img.width * scaleFactor) / 2;
        const cy = imgY + (img.height * scaleFactor) / 2;
        const rad = -imageRotation * Math.PI / 180;
        const dx = logicalX - cx;
        const dy = logicalY - cy;
        logicalX = cx + dx * Math.cos(rad) - dy * Math.sin(rad);
        logicalY = cy + dx * Math.sin(rad) + dy * Math.cos(rad);
    }

    // 3. Rimuovi l'offset dell'immagine per ottenere coordinate relative all'immagine
    const relativeX = logicalX - imgX;
    const relativeY = logicalY - imgY;
    
    // 4. Se c'è un'immagine, converti in coordinate dell'immagine originale
    // Altrimenti usa direttamente le coordinate relative
    let x, y;
    if (img.width && img.height && scaleFactor !== 1) {
        x = relativeX / scaleFactor;
        y = relativeY / scaleFactor;
    } else {
        // Senza immagine o scaleFactor=1, usa coordinate relative direttamente
        x = relativeX;
        y = relativeY;
    }
    
    
    return { x, y };
}

function getDistance(touch1, touch2) {
    const dx = touch2.clientX - touch1.clientX;
    const dy = touch2.clientY - touch1.clientY;
    return Math.sqrt(dx * dx + dy * dy);
}

function addPoint(x, y) {
    // Al primo punto, deseleziona il segmento corrente per nascondere le misure
    if (points.length === 0) {
        selectedSegment = null;
        updateMeasurement();
    }

    points.push({ x, y });
    addDebugLog('ADD_POINT', `aggiunto punto ${points.length}: (${x.toFixed(1)}, ${y.toFixed(1)}) - points[0]=${points[0] ? `(${points[0].x.toFixed(1)},${points[0].y.toFixed(1)})` : 'null'}`);

    if (points.length === 2) {
        // Differisci la creazione del segmento per permettere l'annullamento con double click
        pendingSegmentTimer = setTimeout(() => {
            createSegment();
            pendingSegmentTimer = null;
            // Forza il ridisegno per assicurarsi che il segmento appaia
            requestAnimationFrame(() => drawCanvas());
        }, 300); // 300ms per permettere double click
    }

    drawCanvas();
}

function cancelCurrentDrawing() {
    if (pendingSegmentTimer) {
        clearTimeout(pendingSegmentTimer);
        pendingSegmentTimer = null;
    }
    if (points.length > 0) {
        points = [];
        previewPoint = null;
        snapPreviewPoint = null;
        // Reset drag state
        isDraggingPoint = false;
        draggedSegment = null;
        draggedPointType = null;
        drawCanvas();
        showToast('Disegno annullato', 'info');
        return true;
    }
    return false;
}

function createSegment() {
    if (drawingMode === 'segment') {
        const segment = {
            id: segmentCounter++,
            name: `Segmento ${segmentCounter - 1}`,
            start: points[0],
            end: points[1]
        };
        segments.push(segment);
        selectedSegment = segment;
        addDebugLog('SEGMENT_CREATED', `id=${segment.id}, start=(${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}), end=(${points[1].x.toFixed(1)},${points[1].y.toFixed(1)})`);
        points = [];
        previewPoint = null;
        updateMeasurement();
        updateSegmentsList();
        saveState();
        checkAndShowFeedbackModal();
        showToast('Nuovo segmento creato', 'success');
        drawCanvas();
    } else if (drawingMode === 'continuous') {
        const segment = {
            id: segmentCounter++,
            name: `Cont ${segmentCounter - 1}`,
            start: points[0],
            end: points[1]
        };
        segments.push(segment);
        selectedSegment = segment;
        points = [points[1]];
        updateMeasurement();
        updateSegmentsList();
        saveState();
        checkAndShowFeedbackModal();
        showToast('Segmento aggiunto alla catena', 'success');
        drawCanvas();
    } else if (drawingMode === 'rectangle') {
        const minX = Math.min(points[0].x, points[1].x);
        const maxX = Math.max(points[0].x, points[1].x);
        const minY = Math.min(points[0].y, points[1].y);
        const maxY = Math.max(points[0].y, points[1].y);
        const topLeft = { x: minX, y: minY };
        const topRight = { x: maxX, y: minY };
        const bottomRight = { x: maxX, y: maxY };
        const bottomLeft = { x: minX, y: maxY };
        const rectSegments = [
            { start: topLeft, end: topRight, name: `Rett${segmentCounter} - Superiore` },
            { start: topRight, end: bottomRight, name: `Rett${segmentCounter} - Destro` },
            { start: bottomRight, end: bottomLeft, name: `Rett${segmentCounter} - Inferiore` },
            { start: bottomLeft, end: topLeft, name: `Rett${segmentCounter} - Sinistro` }
        ];
        rectSegments.forEach(seg => {
            segments.push({ id: segmentCounter++, name: seg.name, start: seg.start, end: seg.end });
        });
        selectedSegment = segments[segments.length - 1];
        points = [];
        previewPoint = null;
        updateMeasurement();
        updateSegmentsList();
        saveState();
        checkAndShowFeedbackModal();
        showToast('Nuovo rettangolo creato (4 segmenti)', 'success');
        drawCanvas();
    } else if (drawingMode === 'circle') {
        const circle = {
            id: segmentCounter++,
            type: 'circle',
            name: `Cerchio ${segmentCounter - 1}`,
            center: points[0],
            radiusPoint: points[1]
        };
        segments.push(circle);
        selectedSegment = circle;
        points = [];
        previewPoint = null;
        updateMeasurement();
        updateSegmentsList();
        saveState();
        checkAndShowFeedbackModal();
        showToast('Nuovo cerchio creato', 'success');
        drawCanvas();
    }
}

function drawGrid() {
    if (!gridEnabled || !img.complete || !img.width || !img.height) return;

    const iw = img.width * scaleFactor;
    const ih = img.height * scaleFactor;
    const shorter = Math.min(iw, ih);

    // Il passo è sempre uguale su entrambi gli assi → celle sempre quadrate
    let step;
    if (gridType === 'thirds') {
        step = shorter / 3;
    } else if (gridType === 'golden') {
        step = shorter / 5;
    } else if (gridType === 'square') {
        step = shorter / 8;
    } else {
        step = shorter / Math.max(1, gridCustomCols);
    }

    if (step <= 0) return;

    // Estendi le linee su tutto il canvas visibile (coordinate logiche pre-zoom)
    const vw = canvas.width / zoomFactor;
    const vh = canvas.height / zoomFactor;

    // Trova la prima linea verticale a sinistra del canvas allineata alla griglia dell'immagine
    const firstX = imgX - Math.ceil(imgX / step) * step;
    const firstY = imgY - Math.ceil(imgY / step) * step;

    ctx.save();
    ctx.globalAlpha = gridOpacity;
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1 / zoomFactor;
    ctx.setLineDash([4 / zoomFactor, 4 / zoomFactor]);

    for (let x = firstX; x <= vw + step; x += step) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, vh);
        ctx.stroke();
    }
    for (let y = firstY; y <= vh + step; y += step) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(vw, y);
        ctx.stroke();
    }

    ctx.setLineDash([]);
    ctx.restore();
}

function getPixelDistance(point1, point2) {
    const dx = point2.x - point1.x;
    const dy = point2.y - point1.y;
    return Math.sqrt(dx * dx + dy * dy);
}

function findNearestEndpoint(x, y, excludePoint = null) {
    let nearestPoint = null;
    // Converti SNAP_DISTANCE da pixel schermo a pixel immagine
    // Questo assicura che la distanza di snap sia costante visivamente
    const effectiveSnapDistance = SNAP_DISTANCE / (scaleFactor * zoomFactor);
    let minDistance = effectiveSnapDistance;

    // Cerca tra tutti gli endpoint dei segmenti esistenti
    segments.forEach((segment) => {
        // I cerchi non hanno endpoint per lo snap, salta
        if (segment.type === 'circle') {
            return;
        }

        // Controlla punto iniziale
        const distToStart = getPixelDistance({ x, y }, segment.start);

        // Escludi il punto se è il primo punto del disegno corrente o il punto trascinato
        const isExcludedStart = (excludePoint && segment.start === excludePoint) ||
                                (points.length > 0 &&
                                 Math.abs(points[0].x - segment.start.x) < 0.1 &&
                                 Math.abs(points[0].y - segment.start.y) < 0.1);

        if (!isExcludedStart && distToStart <= minDistance) {
            minDistance = distToStart;
            nearestPoint = { ...segment.start };
        }

        // Controlla punto finale
        const distToEnd = getPixelDistance({ x, y }, segment.end);

        // Escludi il punto se è il primo punto del disegno corrente o il punto trascinato
        const isExcludedEnd = (excludePoint && segment.end === excludePoint) ||
                              (points.length > 0 &&
                               Math.abs(points[0].x - segment.end.x) < 0.1 &&
                               Math.abs(points[0].y - segment.end.y) < 0.1);

        if (!isExcludedEnd && distToEnd <= minDistance) {
            minDistance = distToEnd;
            nearestPoint = { ...segment.end };
        }
    });

    return nearestPoint;
}

function calculateDistance(point1, point2) {
    const pixelDistance = getPixelDistance(point1, point2);

    const referencePx = parseFloat(document.getElementById('scale').value);
    const realMm = parseFloat(document.getElementById('real').value);

    // Se non è stato impostato un rapporto valido, mostra i pixel
    if (!referencePx || referencePx <= 0 || !realMm || realMm <= 0) {
        return pixelDistance.toFixed(2);
    }

    // Formula corretta: pixelDistance * (realMm / referencePx)
    const realDistance = pixelDistance * (realMm / referencePx);
    return realDistance.toFixed(2);
}

function getSegmentAngleDeg(segment) {
    if (!segment || segment.type === 'circle') return null;
    const dx = segment.end.x - segment.start.x;
    const dy = segment.end.y - segment.start.y;
    let deg = Math.atan2(dy, dx) * (180 / Math.PI);
    if (deg < 0) deg += 360;
    return deg;
}

function getAngleBetweenSegments(seg1, seg2) {
    const a1 = getSegmentAngleDeg(seg1);
    const a2 = getSegmentAngleDeg(seg2);
    if (a1 === null || a2 === null) return null;
    let diff = Math.abs(a1 - a2) % 360;
    return diff > 180 ? 360 - diff : diff;
}

function selectSegment(x, y) {
    let newSelectedSegment = null;
    let minDistance = Infinity;

    // Trova il segmento più vicino
    segments.forEach(segment => {
        let distance;

        if (segment.type === 'circle') {
            // Per i cerchi: calcola distanza dal bordo del cerchio
            distance = distanceToCircle(x, y, segment);
        } else {
            // Per i segmenti: calcola distanza dalla linea
            distance = distanceToSegment(x, y, segment);
        }

        if (distance < SEGMENT_SELECT_DISTANCE && distance < minDistance) {
            minDistance = distance;
            newSelectedSegment = segment;
        }
    });

    // Se è stato trovato un segmento e non è quello già selezionato
    if (newSelectedSegment && newSelectedSegment !== selectedSegment) {
        selectedSegment = newSelectedSegment;
        // IMPORTANTE: NON resettare points[] se c'è un disegno in corso!
        // Altrimenti col pennino il touchStart del secondo click cancella il primo punto
        if (points.length === 0) {
            points = []; // Reset punti temporanei solo se non stiamo disegnando
        }

        // Abilita il pulsante "Imposta come riferimento"
        const setRefBtn = document.getElementById('set-reference-btn');
        if (setRefBtn) {
            setRefBtn.disabled = false;
        }

        showToast(`Selezionato: ${selectedSegment.name}`, 'info');
        updateMeasurement();

        return true; // Evento gestito: segmento selezionato
    }

    // Restituisce true solo se è stato effettivamente selezionato un segmento
    return newSelectedSegment !== null;
}

function distanceToSegment(x, y, segment) {
    const v1 = { x: segment.end.x - segment.start.x, y: segment.end.y - segment.start.y };
    const v2 = { x: x - segment.start.x, y: y - segment.start.y };

    const dot = v1.x * v2.x + v1.y * v2.y;
    const lenSq = v1.x * v1.x + v1.y * v1.y;
    let t = dot / lenSq;

    t = Math.max(0, Math.min(1, t));

    const projection = {
        x: segment.start.x + t * v1.x,
        y: segment.start.y + t * v1.y
    };

    const distanceSq = Math.pow(x - projection.x, 2) + Math.pow(y - projection.y, 2);
    return Math.sqrt(distanceSq);
}

function distanceToCircle(x, y, circle) {
    // Calcola la distanza dal centro del cerchio
    const distanceFromCenter = getPixelDistance({ x, y }, circle.center);

    // Calcola il raggio del cerchio
    const radius = getPixelDistance(circle.center, circle.radiusPoint);

    // Restituisce la distanza dal bordo del cerchio
    // Se il punto è dentro il cerchio, la distanza è negativa (ma prendiamo il valore assoluto)
    return Math.abs(distanceFromCenter - radius);
}

function findNearestPoint(x, y) {
    let nearestSegment = null;
    let nearestPointType = null;
    let minDistance = CONTROL_POINT_SELECTED_RADIUS * 2; // Soglia di selezione

    segments.forEach(segment => {
        if (segment.type === 'circle') {
            // Per i cerchi: controlla centro e radiusPoint
            const distToCenter = getPixelDistance({ x, y }, segment.center);
            if (distToCenter < minDistance) {
                minDistance = distToCenter;
                nearestSegment = segment;
                nearestPointType = 'center';
            }

            const distToRadiusPoint = getPixelDistance({ x, y }, segment.radiusPoint);
            if (distToRadiusPoint < minDistance) {
                minDistance = distToRadiusPoint;
                nearestSegment = segment;
                nearestPointType = 'radiusPoint';
            }
        } else {
            // Per i segmenti: controlla start e end
            const distToStart = getPixelDistance({ x, y }, segment.start);
            if (distToStart < minDistance) {
                minDistance = distToStart;
                nearestSegment = segment;
                nearestPointType = 'start';
            }

            const distToEnd = getPixelDistance({ x, y }, segment.end);
            if (distToEnd < minDistance) {
                minDistance = distToEnd;
                nearestSegment = segment;
                nearestPointType = 'end';
            }
        }
    });

    return nearestSegment ? { segment: nearestSegment, pointType: nearestPointType } : null;
}

// === FUNZIONI UI E UTILITA' ===
function getGridCellMm() {
    if (!gridEnabled || !img.complete || !img.width || !img.height) return null;
    const shorter = Math.min(img.width, img.height);
    let N;
    if (gridType === 'thirds') N = 3;
    else if (gridType === 'golden') N = 5;
    else if (gridType === 'square') N = 8;
    else N = Math.max(1, gridCustomCols);
    const cellPixels = shorter / N;
    const referencePx = parseFloat(document.getElementById('scale')?.value);
    const realMm = parseFloat(document.getElementById('real')?.value);
    if (!referencePx || !realMm || referencePx <= 0 || realMm <= 0) return null;
    return (cellPixels * (realMm / referencePx)).toFixed(2);
}

function updateMeasurement() {
    const gridCellMm = getGridCellMm();
    const gridStr = gridCellMm !== null ? ` | ⊞ ${gridCellMm}mm` : '';

    if (selectedSegment) {
        let pixelDistance, realDistance, statusText;

        if (selectedSegment.type === 'circle') {
            const radiusPixels = getPixelDistance(selectedSegment.center, selectedSegment.radiusPoint);
            const radiusReal = calculateDistance(selectedSegment.center, selectedSegment.radiusPoint);
            const diameterReal = (parseFloat(radiusReal) * 2).toFixed(2);

            pixelDistance = radiusPixels;
            realDistance = radiusReal;
            statusText = `${selectedSegment.name}: r=${radiusReal}mm | ø=${diameterReal}mm${gridStr}`;
        } else {
            pixelDistance = getPixelDistance(selectedSegment.start, selectedSegment.end);
            realDistance = calculateDistance(selectedSegment.start, selectedSegment.end);
            const angleDeg = getSegmentAngleDeg(selectedSegment);
            const angleStr = angleDeg !== null ? ` | ${angleDeg.toFixed(1)}°` : '';
            statusText = `${selectedSegment.name}: ${pixelDistance.toFixed(1)}px → ${realDistance} mm${angleStr}${gridStr}`;
        }

        const pixelSelElement = document.getElementById('pixelsel');
        const realSelElement = document.getElementById('realsel');

        if (pixelSelElement) {
            pixelSelElement.value = pixelDistance.toFixed(3);
        }
        if (realSelElement) {
            realSelElement.value = realDistance;
        }
        if (currentMeasurement) {
            currentMeasurement.textContent = statusText;
        }
    } else {
        const pixelSelElement = document.getElementById('pixelsel');
        const realSelElement = document.getElementById('realsel');

        if (pixelSelElement) {
            pixelSelElement.value = '';
        }
        if (realSelElement) {
            realSelElement.value = '';
        }
        if (currentMeasurement) {
            currentMeasurement.textContent = gridCellMm !== null
                ? `Nessuna selezione${gridStr}`
                : 'Nessuna selezione';
        }
    }
}

function setAsReference() {
    const scaleElement = document.getElementById('scale');
    const realElement = document.getElementById('real');

    const referencePx = parseFloat(scaleElement?.value);
    const realMm = parseFloat(realElement?.value);

    // Validazione: entrambi i campi devono essere compilati e maggiori di zero
    if (!referencePx || referencePx <= 0 || !realMm || realMm <= 0) {
        showToast('Inserisci valori validi in "Riferimento (px)" e "Misura reale (mm)"', 'warning');
        return;
    }

    // Calcola il rapporto
    const ratio = realMm / referencePx;

    showToast(`Rapporto di scala applicato: ${referencePx.toFixed(1)}px = ${realMm}mm (${ratio.toFixed(4)} mm/px)`, 'success');

    // Ridisegna tutto con il nuovo rapporto
    updateMeasurement();
    updateSegmentsList();
    drawCanvas();
}

function selectSegmentById(id) {
    const seg = segments.find(s => s.id === id);
    if (!seg) return;
    selectedSegment = seg;
    updateMeasurement();
    updateSegmentsList();
    drawCanvas();
}

function updateSegmentsList() {
    // Aggiorna status bar
    if (segmentsStatus) {
        segmentsStatus.textContent = `${segments.length} misure`;
    }
    if (segmentsCount) {
        segmentsCount.textContent = segments.length;
    }

    if (!segmentsList) return;

    if (segments.length === 0) {
        segmentsList.innerHTML = '<div class="list-group-item text-muted text-center">Nessun segmento creato</div>';
        return;
    }

    segmentsList.innerHTML = '';

    segments.forEach((segment, index) => {
        const segmentItem = createSegmentListItem(segment, index);
        segmentsList.appendChild(segmentItem);
    });

    saveStateToStorage();
}

function createSegmentListItem(segment, index) {
    const item = document.createElement('div');
    item.className = `list-group-item d-flex justify-content-between align-items-center ${segment === selectedSegment ? 'active' : ''}`;
    item.dataset.id = segment.id;

    let pixelDistance, realDistance, measurementText;

    if (segment.type === 'circle') {
        pixelDistance = getPixelDistance(segment.center, segment.radiusPoint);
        realDistance = calculateDistance(segment.center, segment.radiusPoint);
        const diameterReal = (parseFloat(realDistance) * 2).toFixed(2);
        measurementText = `r: ${realDistance}mm | ø: ${diameterReal}mm`;
    } else {
        pixelDistance = getPixelDistance(segment.start, segment.end);
        realDistance = calculateDistance(segment.start, segment.end);
        measurementText = `${pixelDistance.toFixed(1)}px → ${realDistance}mm`;
    }

    item.innerHTML = `
        <div class="flex-grow-1">
            <div class="fw-bold segment-name" contenteditable="true" style="font-size: 0.9rem;" data-seg-id="${segment.id}">${segment.name}</div>
            <div class="text-muted" style="font-size: 0.8rem;">${measurementText}</div>
        </div>
        <div class="btn-group btn-group-sm">
            <button class="btn btn-outline-primary" data-action="select" data-id="${segment.id}" title="Seleziona">
                <i class="fas fa-eye"></i>
            </button>
            <button class="btn btn-outline-danger" data-action="delete" data-id="${segment.id}" title="Elimina">
                <i class="fas fa-trash"></i>
            </button>
        </div>
    `;

    return item;
}

function deleteSegment(segment) {
    showConfirmModal(
        `Vuoi eliminare "${segment.name}"?`,
        () => {
            segments = segments.filter(s => s !== segment);
            if (selectedSegment === segment) {
                selectedSegment = null;
                updateMeasurement();
            }
            updateSegmentsList();
            saveState();
            drawCanvas();
            showToast('Segmento eliminato', 'warning');
        }
    );
}

function undoLastSegment() {
    undo();
}

function deleteAllSegments() {
    if (segments.length === 0) {
        showToast('Nessun segmento da eliminare', 'info');
        return;
    }

    showConfirmModal(
        'Vuoi eliminare tutti i segmenti?',
        () => {
            segments = [];
            selectedSegment = null;
            points = [];
            updateMeasurement();
            updateSegmentsList();
            saveState();
            drawCanvas();
            showToast('Tutti i segmenti eliminati', 'warning');
        }
    );
}

function showTouchFeedback(x, y) {
    const rect = canvas.getBoundingClientRect();
    const indicator = touchIndicator;
    
    indicator.style.left = (x - rect.left) + 'px';
    indicator.style.top = (y - rect.top) + 'px';
    indicator.classList.add('active');
    
    setTimeout(() => {
        indicator.classList.remove('active');
    }, 200);
}

function addDebugLog(eventType, details) {
    if (!DEBUG_MODE) return; // Non loggare se debug è disabilitato

    try {
        // Timestamp semplice compatibile con tutti i browser
        const now = new Date();
        const timestamp = now.toTimeString().split(' ')[0] + '.' + now.getMilliseconds().toString().padStart(3, '0');

        const logEntry = {
            time: timestamp,
            event: eventType,
            details: details
        };

        debugLog.push(logEntry);

        // Mantieni solo le ultime MAX_DEBUG_ENTRIES voci
        if (debugLog.length > MAX_DEBUG_ENTRIES) {
            debugLog.shift();
        }

        updateDebugDisplay();
    } catch (error) {
        // Fallback se c'è un errore
        console.error('Debug log error:', error);
        debugLog.push({
            time: Date.now(),
            event: eventType,
            details: details
        });
    }
}

function updateDebugDisplay() {
    const debugLogElement = document.getElementById('debug-log');
    if (!debugLogElement) return;

    if (debugLog.length === 0) {
        debugLogElement.innerHTML = '<div class="text-muted">Log eventi pronto...</div>';
        return;
    }

    const html = debugLog.map(entry => {
        const colorClass =
            entry.event.includes('CLICK') ? 'text-primary' :
            entry.event.includes('TOUCH') ? 'text-success' :
            entry.event.includes('SNAP') ? 'text-warning' :
            entry.event.includes('SEGMENT') ? 'text-info' :
            entry.event.includes('IGNORED') ? 'text-danger' :
            'text-secondary';

        return `<div class="${colorClass}">
            <strong>[${entry.time}]</strong> ${entry.event}: ${entry.details}
        </div>`;
    }).reverse().join('');

    debugLogElement.innerHTML = html;
    debugLogElement.scrollTop = 0;
}

function clearDebugLog() {
    debugLog = [];
    updateDebugDisplay();
}

function showToast(message, type = 'info') {
    const toast = document.getElementById('info-toast');
    const toastBody = document.getElementById('toast-body');
    const toastHeader = toast.querySelector('.toast-header i');

    // Set icon and color based on type
    toastHeader.className = `fas me-2 ${
        type === 'success' ? 'fa-check-circle text-success' :
        type === 'warning' ? 'fa-exclamation-triangle text-warning' :
        type === 'error' ? 'fa-times-circle text-danger' :
        'fa-info-circle text-primary'
    }`;

    toastBody.textContent = message;

    const bsToast = new bootstrap.Toast(toast, {
        delay: 1000
    });
    bsToast.show();
}

function showConfirmModal(message, onConfirm) {
    const modal = document.getElementById('confirmModal');
    const modalBody = document.getElementById('modal-body');
    const confirmBtn = document.getElementById('confirm-action');
    
    modalBody.textContent = message;
    
    // Remove old event listeners
    const newConfirmBtn = confirmBtn.cloneNode(true);
    confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);
    
    // Add new event listener
    newConfirmBtn.addEventListener('click', () => {
        onConfirm();
        const bsModal = bootstrap.Modal.getInstance(modal);
        bsModal.hide();
    });
    
    const bsModal = new bootstrap.Modal(modal);
    bsModal.show();
}

function updateZoomLevel() {
    const percentage = Math.round(zoomFactor * 100);
    if (zoomLevel) {
        zoomLevel.textContent = `Zoom: ${percentage}%`;
    }
}

function resetView() {
    zoomFactor = 1;
    panX = 0;
    panY = 0;
    imgX = centerX + panX;
    imgY = centerY + panY;
    updateZoomLevel();
    saveState();
    drawCanvas();
}

function zoomIn() {
    zoomFactor = Math.min(5, zoomFactor + 0.2);
    adjustPanForZoom(zoomFactor);
    updateZoomLevel();
    saveState();
    drawCanvas();
}

function zoomOut() {
    zoomFactor = Math.max(0.5, zoomFactor - 0.2);
    adjustPanForZoom(zoomFactor);
    updateZoomLevel();
    saveState();
    drawCanvas();
}

// === FUNZIONI ZOOM ===
function adjustPanForZoom(newZoom) {
    if (!img.width || !img.height) return;
    
    // Calcola il centro desiderato nel sistema scalato
    const targetCenterX = canvas.width / 2 / newZoom;
    const targetCenterY = canvas.height / 2 / newZoom;
    
    // Il centro dell'immagine dovrebbe essere al centro del canvas scalato
    const imageCenterX = (img.width * scaleFactor) / 2;
    const imageCenterY = (img.height * scaleFactor) / 2;
    
    // Calcola panX e panY per centrare l'immagine
    panX = targetCenterX - centerX - imageCenterX;
    panY = targetCenterY - centerY - imageCenterY;
    
    // Aggiorna imgX e imgY
    imgX = centerX + panX;
    imgY = centerY + panY;
}

// === FUNZIONI TEMA ===
function setTheme(theme) {
    currentTheme = theme;
    document.documentElement.setAttribute('data-theme', theme);

    // Salva preferenza in localStorage
    localStorage.setItem('imgmeasure-theme', theme);

    // Ridisegna canvas con nuovi colori
    drawCanvas();

    // Feedback visivo
    const themeNames = {
        'light': 'Tema Chiaro',
        'dark': 'Tema Scuro',
        'contrast': 'Alto Contrasto'
    };
    showToast(`${themeNames[theme]} attivato`, 'info');
}

// === SALVATAGGIO E RIPRISTINO STATO ===

function saveStateToStorage() {
    try {
        const state = {
            segments: segments,
            segmentCounter: segmentCounter
        };
        localStorage.setItem('imgmeasure-state', JSON.stringify(state));
    } catch (e) {
        console.warn('Impossibile salvare lo stato:', e);
    }
}

function loadStateFromStorage() {
    try {
        const saved = localStorage.getItem('imgmeasure-state');
        if (!saved) return;

        const state = JSON.parse(saved);
        if (!state.segments || !Array.isArray(state.segments) || state.segments.length === 0) return;

        segments = state.segments;
        segmentCounter = state.segmentCounter || (segments.length + 1);

        updateSegmentsList();
        drawCanvas();

        showToast(`${segments.length} segmenti ripristinati. Carica l'immagine per visualizzarli.`, 'info');
    } catch (e) {
        console.warn('Impossibile ripristinare lo stato:', e);
        localStorage.removeItem('imgmeasure-state');
    }
}

function loadThemeFromStorage() {
    const savedTheme = localStorage.getItem('imgmeasure-theme');
    if (savedTheme && ['light', 'dark', 'contrast'].includes(savedTheme)) {
        currentTheme = savedTheme;
        document.documentElement.setAttribute('data-theme', savedTheme);
    }
}

// === FUNZIONI FEEDBACK ===
function checkAndShowFeedbackModal() {
    // Controlla se il modal non è mai stato mostrato
    const feedbackStatus = localStorage.getItem('imgmeasure-feedback-status');

    // Se l'utente ha già risposto (yes, later, never), non mostrare più
    if (feedbackStatus) {
        return;
    }

    // Se è già stato mostrato in questa sessione, non mostrare di nuovo
    if (feedbackShown) {
        return;
    }

    // Controlla se abbiamo raggiunto il numero di segmenti richiesto
    if (segments.length === FEEDBACK_TRIGGER_COUNT) {
        feedbackShown = true; // Segna come mostrato in questa sessione

        // Mostra il modal dopo un piccolo delay per non essere troppo invasivo
        setTimeout(() => {
            const feedbackModal = new bootstrap.Modal(document.getElementById('feedbackModal'));
            feedbackModal.show();
        }, 1000);
    }
}

function handleFeedbackResponse(response) {
    // Salva la risposta in localStorage per non mostrare più il modal
    localStorage.setItem('imgmeasure-feedback-status', response);

    // Chiudi il modal
    const feedbackModal = bootstrap.Modal.getInstance(document.getElementById('feedbackModal'));
    if (feedbackModal) {
        feedbackModal.hide();
    }

    if (response === 'yes') {
        showToast('Grazie per il tuo feedback!', 'success');
    } else if (response === 'never') {
        showToast('Ok, non ti disturberemo più', 'info');
    }
}

function openFeedbackManually() {
    // Funzione chiamata quando si clicca il pulsante feedback nella navbar
    const feedbackModal = new bootstrap.Modal(document.getElementById('feedbackModal'));
    feedbackModal.show();
}

// === EXPORT ===

function exportMeasurementsCSV() {
    if (segments.length === 0) {
        showToast('Nessuna misura da esportare', 'warning');
        return;
    }
    const rows = [['ID', 'Nome', 'Pixel', 'Misura (mm)', 'Angolo (°)']];
    segments.forEach(seg => {
        let px, real, angle;
        if (seg.type === 'circle') {
            px = getPixelDistance(seg.center, seg.radiusPoint).toFixed(2);
            real = calculateDistance(seg.center, seg.radiusPoint);
            angle = '';
        } else {
            px = getPixelDistance(seg.start, seg.end).toFixed(2);
            real = calculateDistance(seg.start, seg.end);
            const deg = getSegmentAngleDeg(seg);
            angle = deg !== null ? deg.toFixed(1) : '';
        }
        rows.push([seg.id, `"${seg.name}"`, px, real, angle]);
    });
    const csv = rows.map(r => r.join(',')).join('\n');
    const a = document.createElement('a');
    a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
    a.download = 'misurazioni.csv';
    a.click();
    showToast('CSV esportato', 'success');
}

function exportImageWithOverlay() {
    if (!img.complete || !img.width) {
        showToast('Nessuna immagine caricata', 'warning');
        return;
    }
    const link = document.createElement('a');
    link.download = 'misurazioni.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('Immagine esportata', 'success');
}

// Funzione rimossa - ora usiamo Bootstrap Offcanvas

// === EVENT LISTENERS ===
document.addEventListener("DOMContentLoaded", function() {
    // Carica tema salvato
    loadThemeFromStorage();

    // Upload
    const uploadElement = document.getElementById('upload');
    if (uploadElement) {
        uploadElement.addEventListener('change', loadImage);
    }

    // Theme cycle button
    const themeOrder = ['dark', 'light', 'contrast'];
    const themeIcons = { dark: 'fa-moon', light: 'fa-sun', contrast: 'fa-adjust' };

    function updateThemeBtn() {
        const btn = document.getElementById('theme-cycle');
        if (!btn) return;
        const icon = btn.querySelector('i');
        if (icon) {
            icon.className = `fas ${themeIcons[currentTheme]}`;
        }
    }

    const themeCycleBtn = document.getElementById('theme-cycle');
    if (themeCycleBtn) {
        themeCycleBtn.addEventListener('click', () => {
            const nextIndex = (themeOrder.indexOf(currentTheme) + 1) % themeOrder.length;
            setTheme(themeOrder[nextIndex]);
            updateThemeBtn();
        });
    }

    updateThemeBtn();

    // Toggle segments visibility button
    const toggleSegmentsBtn = document.getElementById('toggle-segments');

    if (toggleSegmentsBtn) {
        toggleSegmentsBtn.addEventListener('click', () => {
            showSegments = !showSegments;
            if (showSegments) {
                toggleSegmentsBtn.classList.add('active');
                showToast('Segmenti visibili', 'info');
            } else {
                toggleSegmentsBtn.classList.remove('active');
                showToast('Segmenti nascosti - immagine pulita', 'info');
            }
            drawCanvas();
        });
    }

    // Toggle preview button
    const togglePreviewBtn = document.getElementById('toggle-preview');

    if (togglePreviewBtn) {
        togglePreviewBtn.addEventListener('click', () => {
            showPreview = !showPreview;
            if (showPreview) {
                togglePreviewBtn.classList.add('active');
                showToast('Anteprima attivata', 'info');
            } else {
                togglePreviewBtn.classList.remove('active');
                previewPoint = null; // Resetta l'anteprima corrente
                showToast('Anteprima disattivata', 'info');
            }
            drawCanvas();
        });
    }

    // Mode buttons
    const modeSelectBtn = document.getElementById('mode-select');
    const modeSegmentBtn = document.getElementById('mode-segment');
    const modeContinuousBtn = document.getElementById('mode-continuous');
    const modeRectangleBtn = document.getElementById('mode-rectangle');
    const modeCircleBtn = document.getElementById('mode-circle');
    const modeValueBtn = document.getElementById('mode-value');

    if (modeValueBtn) {
        modeValueBtn.addEventListener('click', () => {
            drawingMode = 'value';
            [modeSelectBtn, modeSegmentBtn, modeContinuousBtn, modeRectangleBtn, modeCircleBtn].forEach(b => b?.classList.remove('active'));
            modeValueBtn.classList.add('active');
            points = [];
            previewPoint = null;
            snapPreviewPoint = null;
            isDraggingPoint = false;
            draggedSegment = null;
            draggedPointType = null;
            drawCanvas();
            showToast('Modalità Valore attivata - tocca un punto per leggere il valore', 'info');
        });
    }

    if (modeSelectBtn) {
        modeSelectBtn.addEventListener('click', () => {
            drawingMode = 'select';
            clearValueMarker();
            modeValueBtn?.classList.remove('active');
            modeSelectBtn.classList.add('active');
            modeSegmentBtn?.classList.remove('active');
            modeContinuousBtn?.classList.remove('active');
            modeRectangleBtn?.classList.remove('active');
            modeCircleBtn?.classList.remove('active');
            points = []; // Reset punti temporanei
            previewPoint = null;
            snapPreviewPoint = null;
            // Reset drag state
            isDraggingPoint = false;
            draggedSegment = null;
            draggedPointType = null;
            drawCanvas();
            showToast('Modalità Selezione attivata - clicca sui segmenti per selezionarli', 'info');
        });
    }

    if (modeSegmentBtn) {
        modeSegmentBtn.addEventListener('click', () => {
            drawingMode = 'segment';
            clearValueMarker();
            modeValueBtn?.classList.remove('active');
            modeSelectBtn?.classList.remove('active');
            modeSegmentBtn.classList.add('active');
            modeContinuousBtn?.classList.remove('active');
            modeRectangleBtn?.classList.remove('active');
            modeCircleBtn?.classList.remove('active');
            points = []; // Reset punti temporanei
            previewPoint = null;
            snapPreviewPoint = null;
            // Reset drag state
            isDraggingPoint = false;
            draggedSegment = null;
            draggedPointType = null;
            drawCanvas();
            showToast('Modalità Segmento attivata', 'info');
        });
    }

    if (modeContinuousBtn) {
        modeContinuousBtn.addEventListener('click', () => {
            drawingMode = 'continuous';
            clearValueMarker();
            modeValueBtn?.classList.remove('active');
            modeSelectBtn?.classList.remove('active');
            modeSegmentBtn?.classList.remove('active');
            modeContinuousBtn.classList.add('active');
            modeRectangleBtn?.classList.remove('active');
            modeCircleBtn?.classList.remove('active');
            points = []; // Reset punti temporanei
            previewPoint = null;
            snapPreviewPoint = null;
            // Reset drag state
            isDraggingPoint = false;
            draggedSegment = null;
            draggedPointType = null;
            drawCanvas();
            showToast('Modalità Segmento Continuativo attivata', 'info');
        });
    }

    if (modeRectangleBtn) {
        modeRectangleBtn.addEventListener('click', () => {
            drawingMode = 'rectangle';
            clearValueMarker();
            modeValueBtn?.classList.remove('active');
            modeSelectBtn?.classList.remove('active');
            modeSegmentBtn?.classList.remove('active');
            modeContinuousBtn?.classList.remove('active');
            modeRectangleBtn.classList.add('active');
            modeCircleBtn?.classList.remove('active');
            points = []; // Reset punti temporanei
            previewPoint = null;
            snapPreviewPoint = null;
            // Reset drag state
            isDraggingPoint = false;
            draggedSegment = null;
            draggedPointType = null;
            drawCanvas();
            showToast('Modalità Rettangolo attivata', 'info');
        });
    }

    if (modeCircleBtn) {
        modeCircleBtn.addEventListener('click', () => {
            drawingMode = 'circle';
            clearValueMarker();
            modeValueBtn?.classList.remove('active');
            modeSelectBtn?.classList.remove('active');
            modeSegmentBtn?.classList.remove('active');
            modeContinuousBtn?.classList.remove('active');
            modeRectangleBtn?.classList.remove('active');
            modeCircleBtn.classList.add('active');
            points = []; // Reset punti temporanei
            previewPoint = null;
            snapPreviewPoint = null;
            // Reset drag state
            isDraggingPoint = false;
            draggedSegment = null;
            draggedPointType = null;
            drawCanvas();
            showToast('Modalità Cerchio attivata - primo click centro, secondo click raggio', 'info');
        });
    }

    // Cancel drawing button
    const cancelDrawingBtn = document.getElementById('cancel-drawing');
    if (cancelDrawingBtn) {
        cancelDrawingBtn.addEventListener('click', () => {
            cancelCurrentDrawing();
        });
    }

    // Event delegation per la lista segmenti (sostituisce i listener individuali)
    if (segmentsList) {
        segmentsList.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-action]');
            if (btn) {
                e.stopPropagation();
                const id = parseInt(btn.dataset.id);
                if (btn.dataset.action === 'select') {
                    selectSegmentById(id);
                    showToast(`Selezionato: ${segments.find(s => s.id === id)?.name || ''}`, 'info');
                } else if (btn.dataset.action === 'delete') {
                    deleteSegment(segments.find(s => s.id === id));
                }
                return;
            }
            const item = e.target.closest('.list-group-item[data-id]');
            if (item) {
                selectSegmentById(parseInt(item.dataset.id));
            }
        });

        segmentsList.addEventListener('focusout', (e) => {
            const nameEl = e.target.closest('.segment-name[data-seg-id]');
            if (!nameEl) return;
            const id = parseInt(nameEl.dataset.segId);
            const seg = segments.find(s => s.id === id);
            if (!seg) return;
            const idx = segments.indexOf(seg);
            seg.name = nameEl.textContent.trim() || (seg.type === 'circle' ? `Cerchio ${idx + 1}` : `Segmento ${idx + 1}`);
            nameEl.textContent = seg.name;
            updateMeasurement();
        });
    }

    // Scale inputs
    const scaleElement = document.getElementById('scale');
    const realElement = document.getElementById('real');
    const setReferenceBtn = document.getElementById('set-reference-btn');

    if (scaleElement) {
        scaleElement.addEventListener('input', () => {
            updateMeasurement();
            updateSegmentsList();
            drawCanvas();
        });
    }

    if (realElement) {
        realElement.addEventListener('input', () => {
            updateMeasurement();
            updateSegmentsList();
            drawCanvas();
        });
    }

    if (setReferenceBtn) {
        setReferenceBtn.addEventListener('click', setAsReference);
    }

    // Controls
    const undoBtn = document.getElementById('undo-btn');
    const deleteAllElement = document.getElementById('deleteall');
    const zoomInElement = document.getElementById('zoom-in');
    const zoomOutElement = document.getElementById('zoom-out');
    const resetElement = document.getElementById('reset');
    const centerElement = document.getElementById('center');

    if (undoBtn) undoBtn.addEventListener('click', undo);
    const redoBtn = document.getElementById('redo-btn');
    if (redoBtn) redoBtn.addEventListener('click', redo);
    if (deleteAllElement) deleteAllElement.addEventListener('click', deleteAllSegments);
    if (zoomInElement) zoomInElement.addEventListener('click', zoomIn);
    if (zoomOutElement) zoomOutElement.addEventListener('click', zoomOut);
    if (resetElement) resetElement.addEventListener('click', resetView);
    if (centerElement) centerElement.addEventListener('click', resetView);
    
    
    // Zoom con rotella del mouse, centrato sul cursore
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        const delta = event.deltaY < 0 ? 0.2 : -0.2;
        const newZoom = Math.max(0.5, Math.min(5, zoomFactor + delta));
        if (newZoom === zoomFactor) return;

        // Mantieni fisso il punto sotto il cursore:
        // imgX_new = cssX * (1/newZoom - 1/zoomFactor) + imgX
        const rect = canvas.getBoundingClientRect();
        const cssX = event.clientX - rect.left;
        const cssY = event.clientY - rect.top;
        const factor = 1 / newZoom - 1 / zoomFactor;
        imgX = cssX * factor + imgX;
        imgY = cssY * factor + imgY;
        panX = imgX - centerX;
        panY = imgY - centerY;

        zoomFactor = newZoom;
        scheduleRedraw();
        updateZoomLevel();
        saveStateDebounced(700);
    }, { passive: false });

    // Resize canvas on window resize
    window.addEventListener('resize', () => {
        resizeCanvas();
        drawCanvas();
    });
    
    // Listener per cambio orientamento
    window.addEventListener('orientationchange', () => {
        setTimeout(() => {
            resizeCanvas();
            drawCanvas();
        }, 100); // Piccolo delay per attendere il cambio viewport
    });

    // Listener per tasto ESC - annulla disegno corrente
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' || event.key === 'Esc') {
            if (drawingMode === 'value' && valueMarker) { clearValueMarker(); drawCanvas(); }
            cancelCurrentDrawing();
        } else if ((event.ctrlKey || event.metaKey) && event.key === 'z' && !event.shiftKey) {
            event.preventDefault();
            undo();
        } else if ((event.ctrlKey || event.metaKey) && (event.key === 'y' || (event.key === 'z' && event.shiftKey))) {
            event.preventDefault();
            redo();
        }
    });

    // Debug log clear button
    const clearDebugBtn = document.getElementById('clear-debug-log');
    if (clearDebugBtn) {
        clearDebugBtn.addEventListener('click', clearDebugLog);
    }

    // Mostra/nascondi pulsante debug in base a DEBUG_MODE
    const debugButton = document.querySelector('[data-bs-target="#debugModal"]');
    if (debugButton) {
        debugButton.style.display = DEBUG_MODE ? '' : 'none';
    }

    // Feedback system event listeners
    const feedbackBtn = document.getElementById('feedback-btn');
    const feedbackYesBtn = document.getElementById('feedback-yes-btn');
    const feedbackLaterBtn = document.getElementById('feedback-later-btn');
    const feedbackNeverBtn = document.getElementById('feedback-never-btn');

    if (feedbackBtn) {
        feedbackBtn.addEventListener('click', openFeedbackManually);
    }

    if (feedbackYesBtn) {
        feedbackYesBtn.addEventListener('click', () => {
            handleFeedbackResponse('yes');
        });
    }

    if (feedbackLaterBtn) {
        feedbackLaterBtn.addEventListener('click', () => {
            handleFeedbackResponse('later');
        });
    }

    if (feedbackNeverBtn) {
        feedbackNeverBtn.addEventListener('click', () => {
            handleFeedbackResponse('never');
        });
    }

    // Feedback buttons for English version
    const feedbackYesBtnEn = document.getElementById('feedback-yes-btn-en');
    const feedbackLaterBtnEn = document.getElementById('feedback-later-btn-en');
    const feedbackNeverBtnEn = document.getElementById('feedback-never-btn-en');

    if (feedbackYesBtnEn) {
        feedbackYesBtnEn.addEventListener('click', () => {
            handleFeedbackResponse('yes');
        });
    }

    if (feedbackLaterBtnEn) {
        feedbackLaterBtnEn.addEventListener('click', () => {
            handleFeedbackResponse('later');
        });
    }

    if (feedbackNeverBtnEn) {
        feedbackNeverBtnEn.addEventListener('click', () => {
            handleFeedbackResponse('never');
        });
    }

    // Language toggle for help modal
    const langToggle = document.getElementById('lang-toggle');
    const helpTitle = document.getElementById('help-title');
    const helpContentIt = document.getElementById('help-content-it');
    const helpContentEn = document.getElementById('help-content-en');
    let currentLang = 'it'; // Default to Italian

    const helpCloseLabelIt = document.getElementById('help-close-label-it');
    const helpCloseLabelEn = document.getElementById('help-close-label-en');

    if (langToggle) {
        langToggle.addEventListener('click', () => {
            if (currentLang === 'it') {
                // Switch to English
                currentLang = 'en';
                helpTitle.textContent = 'Help & Information';
                helpCloseLabelIt.classList.add('d-none');
                helpCloseLabelEn.classList.remove('d-none');
                langToggle.innerHTML = '<i class="fas fa-language"></i> IT';
                helpContentIt.classList.add('d-none');
                helpContentEn.classList.remove('d-none');
            } else {
                // Switch to Italian
                currentLang = 'it';
                helpTitle.textContent = 'Guida & Informazioni';
                helpCloseLabelIt.classList.remove('d-none');
                helpCloseLabelEn.classList.add('d-none');
                langToggle.innerHTML = '<i class="fas fa-language"></i> EN';
                helpContentEn.classList.add('d-none');
                helpContentIt.classList.remove('d-none');
            }
        });
    }

    // Language toggle for feedback modal
    const feedbackLangToggle = document.getElementById('feedback-lang-toggle');
    const feedbackTitle = document.getElementById('feedback-title');
    const feedbackContentIt = document.getElementById('feedback-content-it');
    const feedbackContentEn = document.getElementById('feedback-content-en');
    const supportContentIt = document.getElementById('support-content-it');
    const supportContentEn = document.getElementById('support-content-en');

    let feedbackCurrentLang = 'it'; // Default to Italian

    if (feedbackLangToggle) {
        feedbackLangToggle.addEventListener('click', () => {
            if (feedbackCurrentLang === 'it') {
                // Switch to English
                feedbackCurrentLang = 'en';
                feedbackTitle.textContent = 'Are you enjoying ImgMeasure?';
                feedbackLangToggle.innerHTML = '<i class="fas fa-language"></i> IT';
                feedbackContentIt.classList.add('d-none');
                feedbackContentEn.classList.remove('d-none');
                supportContentIt.classList.add('d-none');
                supportContentEn.classList.remove('d-none');
            } else {
                // Switch to Italian
                feedbackCurrentLang = 'it';
                feedbackTitle.textContent = 'Ti sta piacendo ImgMeasure?';
                feedbackLangToggle.innerHTML = '<i class="fas fa-language"></i> EN';
                feedbackContentEn.classList.add('d-none');
                feedbackContentIt.classList.remove('d-none');
                supportContentEn.classList.add('d-none');
                supportContentIt.classList.remove('d-none');
            }
        });
    }

    // Rotazione immagine
    const rotationSlider = document.getElementById('rotation-slider');
    const rotationInput = document.getElementById('rotation-input');

    function applyRotation(deg) {
        imageRotation = Math.max(0, Math.min(360, deg));
        if (rotationSlider) rotationSlider.value = imageRotation;
        if (rotationInput) rotationInput.value = imageRotation;
        drawCanvas();
        saveStateDebounced(600);
    }

    if (rotationSlider) {
        rotationSlider.addEventListener('input', e => applyRotation(parseInt(e.target.value)));
    }
    if (rotationInput) {
        rotationInput.addEventListener('input', e => {
            const v = parseInt(e.target.value);
            if (!isNaN(v)) applyRotation(v);
        });
        rotationInput.addEventListener('blur', e => {
            const v = parseInt(e.target.value);
            applyRotation(isNaN(v) ? 0 : v);
        });
    }

    // Studio dei valori: controlli
    ['original', 'gray', 'levels'].forEach(view => {
        document.getElementById('value-view-' + view)?.addEventListener('change', () => setValueView(view));
    });
    document.getElementById('toggle-values')?.addEventListener('click', () => {
        setValueView(valueView === 'original' ? valueLastView : 'original');
    });
    document.getElementById('value-levels')?.addEventListener('input', e => {
        valueLevels = parseInt(e.target.value);
        document.getElementById('value-levels-label').textContent = valueLevels;
        syncValueThresholdVisibility();
        scheduleValueRebuild();
    });
    document.getElementById('value-threshold')?.addEventListener('input', e => {
        valueThreshold = parseInt(e.target.value) / 100;
        document.getElementById('value-threshold-label').textContent = e.target.value + '%';
        scheduleValueRebuild();
    });
    document.getElementById('value-blur')?.addEventListener('input', e => {
        valueBlurPct = parseFloat(e.target.value);
        document.getElementById('value-blur-label').textContent = valueBlurPct.toFixed(1) + '%';
        scheduleValueRebuild();
    });
    document.getElementById('value-autocontrast')?.addEventListener('change', e => {
        valueAutoContrast = e.target.checked;
        scheduleValueRebuild();
    });

    const rotationResetBtn = document.getElementById('rotation-reset');
    if (rotationResetBtn) {
        rotationResetBtn.addEventListener('click', () => applyRotation(0));
    }

    // Griglia di riferimento
    const gridToggle = document.getElementById('grid-toggle');
    const gridTypeEl = document.getElementById('grid-type');
    const gridCustomInputs = document.getElementById('grid-custom-inputs');
    const gridColsEl = document.getElementById('grid-cols');
    const gridRowsEl = document.getElementById('grid-rows');
    const gridOpacityEl = document.getElementById('grid-opacity');
    const gridColorEl = document.getElementById('grid-color');

    if (gridToggle) {
        gridToggle.addEventListener('change', e => { gridEnabled = e.target.checked; drawCanvas(); updateMeasurement(); });
    }
    if (gridTypeEl) {
        gridTypeEl.addEventListener('change', e => {
            gridType = e.target.value;
            if (gridCustomInputs) gridCustomInputs.classList.toggle('d-none', gridType !== 'custom');
            drawCanvas(); updateMeasurement();
        });
    }
    if (gridColsEl) gridColsEl.addEventListener('input', e => { gridCustomCols = parseInt(e.target.value) || 4; drawCanvas(); updateMeasurement(); });
    if (gridOpacityEl) gridOpacityEl.addEventListener('input', e => { gridOpacity = parseFloat(e.target.value); drawCanvas(); });
    if (gridColorEl) gridColorEl.addEventListener('input', e => { gridColor = e.target.value; drawCanvas(); });

    // Export
    const exportCsvBtn = document.getElementById('export-csv');
    const exportImgBtn = document.getElementById('export-img');
    if (exportCsvBtn) exportCsvBtn.addEventListener('click', exportMeasurementsCSV);
    if (exportImgBtn) exportImgBtn.addEventListener('click', exportImageWithOverlay);

    // Drag & Drop
    const canvasContainer = document.querySelector('.canvas-container');
    document.body.addEventListener('dragover', e => {
        e.preventDefault();
        if (canvasContainer) canvasContainer.classList.add('drag-over');
    });
    document.body.addEventListener('dragleave', e => {
        if (!e.relatedTarget || !document.body.contains(e.relatedTarget)) {
            if (canvasContainer) canvasContainer.classList.remove('drag-over');
        }
    });
    document.body.addEventListener('drop', e => {
        e.preventDefault();
        if (canvasContainer) canvasContainer.classList.remove('drag-over');
        const file = e.dataTransfer?.files?.[0];
        if (file && file.type.startsWith('image/')) {
            loadImage({ target: { files: [file] } });
        }
    });

    // Initialize
    resizeCanvas();
    updateSegmentsList();
    showToast('Applicazione pronta. Carica un\'immagine per iniziare.', 'info');
    if (DEBUG_MODE) {
        addDebugLog('APP_START', 'Applicazione inizializzata');
    }
});

