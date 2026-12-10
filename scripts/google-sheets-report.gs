/**
 * Bound Google Apps Script for the Core Finish Library operations workbook.
 *
 * Script properties:
 *   REPORT_WEBHOOK_TOKEN  same random value as the Worker secret
 *   REPORT_SPREADSHEET_ID destination Google Sheet id (optional when bound to that Sheet)
 *
 * Deploy as a Web App that executes as the owner. Give the deployment URL to the Worker as
 * REPORT_WEBHOOK_URL. The Cloudflare hourly cron posts one compact snapshot; this script upserts
 * it by UTC hour and refreshes the readable current-state page.
 */

const SNAPSHOT_HEADERS = [
  "Hour (UTC)", "Health", "High issues", "Medium issues", "Low issues", "Worker requests",
  "Worker errors", "Average wait ms", "People", "Materials", "Finishes", "Models",
  "Render requests", "Open requests", "Delivered requests", "Learning modules started",
  "Learning modules completed", "Generated at"
];

const SNAPSHOT_KEYS = [
  "hour", "healthStatus", "issuesHigh", "issuesMedium", "issuesLow", "workerRequests",
  "workerErrors", "averageWaitMs", "profiles", "materials", "finishes", "models",
  "renderRequests", "openRequests", "deliveredRequests", "learningStarted",
  "learningCompleted", "generatedAt"
];

function workbook_() {
  const id = PropertiesService.getScriptProperties().getProperty("REPORT_SPREADSHEET_ID");
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(book, name) {
  return book.getSheetByName(name) || book.insertSheet(name);
}

function doPost(event) {
  const expected = PropertiesService.getScriptProperties().getProperty("REPORT_WEBHOOK_TOKEN");
  const payload = JSON.parse((event.postData && event.postData.contents) || "{}");
  if (!expected || payload.token !== expected) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Unauthorized" })).setMimeType(ContentService.MimeType.JSON);
  }
  if (payload.source !== "core-finish-library" || !payload.snapshot || !payload.snapshot.hour) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: "Invalid payload" })).setMimeType(ContentService.MimeType.JSON);
  }
  updateReport_(payload.snapshot);
  return ContentService.createTextOutput(JSON.stringify({ ok: true, hour: payload.snapshot.hour })).setMimeType(ContentService.MimeType.JSON);
}

function updateReport_(snapshot) {
  const book = workbook_();
  const snapshots = sheet_(book, "Snapshots");
  if (snapshots.getLastRow() < 6) snapshots.getRange(6, 2, 1, SNAPSHOT_HEADERS.length).setValues([SNAPSHOT_HEADERS]);
  const row = SNAPSHOT_KEYS.map((key) => snapshot[key] == null ? "" : snapshot[key]);
  const hours = snapshots.getLastRow() > 6 ? snapshots.getRange(7, 2, snapshots.getLastRow() - 6, 1).getDisplayValues().flat() : [];
  const existing = hours.indexOf(String(snapshot.hour));
  const target = existing >= 0 ? existing + 7 : Math.max(7, snapshots.getLastRow() + 1);
  snapshots.getRange(target, 2, 1, row.length).setValues([row]);
  snapshots.setFrozenRows(6);
  snapshots.getRange(6, 2, 1, SNAPSHOT_HEADERS.length).setFontWeight("bold").setBackground("#233B50").setFontColor("#ffffff");

  const current = sheet_(book, "Current");
  const currentRows = [
    ["Overall health", snapshot.healthStatus],
    ["High-priority issues", snapshot.issuesHigh],
    ["Medium-priority issues", snapshot.issuesMedium],
    ["Worker errors", snapshot.workerErrors],
    ["Average wait (ms)", snapshot.averageWaitMs],
    ["People", snapshot.profiles],
    ["Materials", snapshot.materials],
    ["Finishes", snapshot.finishes],
    ["Models", snapshot.models],
    ["Open requests", snapshot.openRequests],
    ["Delivered requests", snapshot.deliveredRequests],
    ["Learning modules completed", snapshot.learningCompleted],
    ["Last updated", snapshot.generatedAt]
  ];
  current.getRange(6, 2, currentRows.length, 2).setValues(currentRows);
  current.getRange("B6:B18").setFontWeight("bold");
  current.getRange("E20:F22").setValues([["Request status", "Count"], ["Open", snapshot.openRequests], ["Delivered", snapshot.deliveredRequests]]);
}

/** Run once after binding the script to the reporting Sheet. */
function installReportingWorkbook() {
  const book = workbook_();
  const snapshots = sheet_(book, "Snapshots");
  const current = sheet_(book, "Current");
  const guide = sheet_(book, "Read me");
  if (snapshots.getLastRow() < 6) snapshots.getRange(6, 2, 1, SNAPSHOT_HEADERS.length).setValues([SNAPSHOT_HEADERS]);
  guide.getRange("B6:C13").setValues([
    ["Core Finish Library reporting", "How to read this workbook"],
    ["Current", "The latest health and scale numbers in plain language."],
    ["Snapshots", "One row per UTC hour; the app remains the source of truth."],
    ["Healthy", "No high or medium automated issues."],
    ["Attention", "At least one medium issue needs review."],
    ["Critical", "At least one high-priority issue needs action."],
    ["Refresh", "Cloudflare posts a new snapshot every hour."],
    ["Security", "Keep the webhook token only in Script Properties and Worker secrets."]
  ]);
  guide.getRange("B6:C6").setFontWeight("bold").setBackground("#E8F0F5").setFontColor("#233B50");
  current.getCharts().forEach((chart) => current.removeChart(chart));
  current.insertChart(current.newChart()
    .setChartType(Charts.ChartType.PIE)
    .addRange(current.getRange("E20:F22"))
    .setOption("title", "Request mix")
    .setOption("is3D", true)
    .setPosition(4, 4, 0, 0)
    .build());
  snapshots.getCharts().forEach((chart) => snapshots.removeChart(chart));
  snapshots.insertChart(snapshots.newChart()
    .setChartType(Charts.ChartType.LINE)
    .addRange(snapshots.getRange("B6:B1000"))
    .addRange(snapshots.getRange("G6:H1000"))
    .setOption("title", "Requests and errors over time")
    .setOption("legend", { position: "bottom" })
    .setPosition(4, 20, 0, 0)
    .build());
  current.activate();
}
