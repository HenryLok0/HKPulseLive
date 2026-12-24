/* HKPulseLive embed card snapshot (no external resources). */
(function () {
  "use strict";
  var REFRESH_MS = 60000;
  var statusEl = document.getElementById("status");
  var clockEl = document.getElementById("clock");

  function tickClock() {
    try {
      clockEl.textContent = new Intl.DateTimeFormat("zh-HK", {
        timeZone: "Asia/Hong_Kong", hour: "2-digit", minute: "2-digit", hour12: false
      }).format(new Date());
    } catch (e) { /* leave placeholder */ }
  }
  tickClock();
  setInterval(tickClock, 15000);

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function renderRows(listEl, rows) {
    listEl.textContent = "";
    rows.forEach(function (row) {
      var li = el("li");
      var sw = el("span", "swatch");
      sw.style.background = row.color;
      var bar = el("span", "bar");
      var fill = el("i");
      fill.style.width = Math.max(0, Math.min(100, row.barPercent)) + "%";
      fill.style.background = row.color;
      bar.appendChild(fill);
      li.appendChild(sw);
      li.appendChild(el("span", "name", row.name));
      li.appendChild(bar);
      li.appendChild(el("span", "val", row.value));
      listEl.appendChild(li);
    });
  }

  function failSoft() {
    statusEl.hidden = false;
    statusEl.textContent = "";
    statusEl.appendChild(document.createTextNode(
      "暫時載入唔到快照數據，唔好意思。可以稍後再試，或者直接"));
    var a = el("a", null, "去 HKPulseLive 主站睇");
    a.href = "https://hkpulselive.henrylok.me/";
    a.target = "_blank"; a.rel = "noopener";
    statusEl.appendChild(a);
    statusEl.appendChild(document.createTextNode("。"));
  }

  function load() {
    // Relative paths: works wherever this file is hosted alongside api/.
    Promise.all([
      fetch("api/activity.json", { cache: "no-cache" }).then(function (r) {
        if (!r.ok) throw new Error("activity " + r.status);
        return r.json();
      }),
      fetch("api/districts.json", { cache: "no-cache" }).then(function (r) {
        if (!r.ok) throw new Error("districts " + r.status);
        return r.json();
      })
    ]).then(function (results) {
      var activity = results[0], districts = results[1];
      var cats = (activity.data && activity.data.categories) || [];
      var top = cats.slice().sort(function (a, b) {
        return b.sharePercent - a.sharePercent;
      }).slice(0, 6);
      var maxShare = top.length ? top[0].sharePercent : 1;
      renderRows(document.getElementById("activity-list"), top.map(function (c) {
        return {
          name: c.labelZh, color: c.color || "#00e5c3",
          barPercent: (c.sharePercent / maxShare) * 100,
          value: c.sharePercent.toFixed(1) + "%"
        };
      }));
      document.getElementById("activities").hidden = top.length === 0;

      var list = (districts.data && districts.data.districts) || [];
      var busy = list.slice().sort(function (a, b) {
        return b.activityIndex - a.activityIndex;
      }).slice(0, 5);
      renderRows(document.getElementById("district-list"), busy.map(function (d) {
        return {
          name: d.nameZh, color: "#ffb020",
          barPercent: d.activityIndex,
          value: "熱鬧指數 " + d.activityIndex
        };
      }));
      document.getElementById("districts").hidden = busy.length === 0;

      var note = document.getElementById("snapshot-note");
      var label = (activity.data && activity.data.snapshotLabel) || "";
      note.textContent = "模擬快照" +
        (activity.generated ? "（" + activity.generated + "）" : "") +
        (label ? " · " + label : "");

      statusEl.hidden = top.length > 0 || busy.length > 0;
      if (statusEl.hidden === false) failSoft();
    }).catch(failSoft);
  }

  load();
  setInterval(load, REFRESH_MS);
})();
