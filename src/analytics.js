(() => {
  const home = document.querySelector('link[rel="canonical"]').href;
  const here = new URL(location.href);
  here.search = here.hash = "";
  here.pathname = here.pathname.replace(/\/index\.html$/, "/");
  if (here.href !== home || document.getElementById("chess-google-tag")) return;

  const id = "G-Q5N6H3PVG2";
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
  window.gtag("js", new Date());
  // Shared games and replays encode the moves in the query string.
  window.gtag("config", id, { page_title: document.title, page_location: home });

  const tag = document.createElement("script");
  tag.id = "chess-google-tag";
  tag.async = true;
  tag.referrerPolicy = "origin";
  tag.src = "https://www.googletagmanager.com/gtag/js?id=" + id;
  document.head.append(tag);
})();
