(function () {
  "use strict";
  var SCREENS = window.GYM_SCREENS || {};
  var TITLES = {home:"الرئيسية",checkin:"تسجيل الحضور","members":"الأعضاء","member-profile":"ملف العضو",schedule:"الجدول","class-roster":"كشف الكلاس",payments:"التحصيل والفلوس",pos:"نقطة البيع",leads:"العملاء المحتملون",whatsapp:"رسائل واتساب",reports:"التقارير","trainers-pt":"المدربون والجلسات الخاصة",plans:"الباقات",staff:"الموظفون والصلاحيات",settings:"الإعدادات","add-member":"إضافة عضو"};
  var main = document.getElementById("screen");
  var sidebar = document.getElementById("sidebar");
  var scrim = document.getElementById("scrim");

  function toast(msg) {
    var t = document.getElementById("toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(t._h); t._h = setTimeout(function () { t.hidden = true; }, 2600);
  }
  function closeSidebar() { sidebar.classList.remove("open"); scrim.hidden = true; document.body.classList.remove("drawer-open"); }
  document.getElementById("openSidebar").addEventListener("click", function () { sidebar.classList.add("open"); scrim.hidden = false; document.body.classList.add("drawer-open"); });
  document.getElementById("closeSidebar").addEventListener("click", closeSidebar);
  scrim.addEventListener("click", closeSidebar);

  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("gym-demo-theme", theme); } catch (e) {}
    document.querySelectorAll("[data-theme-btn]").forEach(function (b) {
      b.classList.toggle("active", b.dataset.themeBtn === theme);
    });
  }
  document.querySelectorAll("[data-theme-btn]").forEach(function (b) {
    b.addEventListener("click", function () { setTheme(b.dataset.themeBtn); });
  });
  setTheme(document.documentElement.dataset.theme || "dark");

  function render() {
    var id = (location.hash.replace("#/", "") || "home");
    if (!SCREENS[id]) id = "home";
    main.innerHTML = SCREENS[id];
    main.dataset.screen = id;
    document.title = TITLES[id] + " — نسخة شرح سيستم الجيم";
    document.querySelectorAll("[data-nav]").forEach(function (a) {
      a.classList.toggle("active", a.dataset.nav === id);
    });
    closeSidebar();
    window.scrollTo(0, 0);
    try { localStorage.setItem("gym-demo-last-screen", id); } catch (e) {}
  }
  window.addEventListener("hashchange", render);
  if (!location.hash) {
    var last = null;
    try { last = localStorage.getItem("gym-demo-last-screen"); } catch (e) {}
    location.hash = "#/" + (SCREENS[last] ? last : "home");
  }
  render();

  /* أزرار الشاشات في القالب: تنقّل معروف أو رسالة إنها هتتوصل بالسيرفر */
  var GOTO = {"إضافة عضو":"add-member","عضو جديد":"add-member","تسجيل الحضور":"checkin","الأعضاء":"members","التحصيل":"payments","تحصيل جديد":"payments","نقطة البيع":"pos","الجدول":"schedule","التقارير":"reports","الباقات":"plans","حفظ العضو":"members"};
  main.addEventListener("click", function (e) {
    var a = e.target.closest("a[href='#']");
    if (a) { e.preventDefault(); return; }
    var btn = e.target.closest("button");
    if (!btn) return;
    var text = (btn.textContent || "").trim();
    for (var k in GOTO) if (text.indexOf(k) !== -1) { location.hash = "#/" + GOTO[k]; return; }
    if (btn.type !== "submit") toast("نسخة شرح — البيانات دي تجريبية للعرض بس");
  });
  document.getElementById("globalSearch").addEventListener("keydown", function (e) {
    if (e.key === "Enter" && e.target.value.trim()) { location.hash = "#/members"; toast("بحث عن: " + e.target.value.trim()); }
  });

  if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
})();
