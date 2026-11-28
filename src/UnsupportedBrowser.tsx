export default function UnsupportedBrowser() {
  return <main>
    <header><img src="/logo-with-name.svg" alt="Commonplace Book" width="250" height="104" /></header>
    <h1>Open in <span>Chrome</span></h1>
    <section aria-label="Supported browser">
      <p>Commonplace Book works only in Google Chrome on a computer.</p>
      <p>Open this website in Chrome on your computer: <strong>{location.host}</strong></p>
    </section>
  </main>;
}
