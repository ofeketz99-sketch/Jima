import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const benefits = [
  { title: "לוכדים מחשבה ברגע", text: "כותבים במהירות וממשיכים הלאה. הסדר מגיע אחר כך, בשקט." },
  { title: "מוצאים את מה שחשוב", text: "חיפוש פשוט וקשרים חכמים מחזירים כל רעיון בדיוק בזמן." },
  { title: "בונים הרגל שנשאר", text: "בלי מערכת מסובכת ובלי מסכים עמוסים — רק מקום נקי לחשוב בו." },
];

function App() {
  return <div className="page">
    <nav>
      <a className="brand" href="#top"><span>◐</span>Clarity</a>
      <div className="nav-links"><a href="#method">איך זה עובד</a><a href="#stories">סיפורים</a><a href="#pricing">מחירים</a></div>
      <a className="nav-cta" href="#start">מתחילים בחינם</a>
    </nav>
    <main id="top">
      <section className="hero">
        <p className="eyebrow">מרחב שקט לרעיונות גדולים</p>
        <h1>המחשבות שלך – מסודרות</h1>
        <p className="lead">Clarity עוזרת לך ללכוד רעיונות, לחבר ביניהם ולהפוך אותם לצעדים ברורים. בלי רעש, בלי עומס.</p>
        <div className="hero-actions"><button>פתחו מרחב חדש</button><a href="#method">ראו איך זה עובד</a></div>
        <form onSubmit={(event) => event.preventDefault()}><input aria-label="כתובת אימייל" placeholder="name@example.com" type="email"/><button>שלחו לי הזמנה</button></form>
      </section>
      <section className="proof"><span>משמש יוצרים וצוותים ב־</span><b>North</b><b>Arc Studio</b><b>קו נקי</b><b>Field Notes</b></section>
      <section className="method" id="method">
        <div><p className="eyebrow">פחות כלים. יותר בהירות.</p><h2>ממחשבה מפוזרת<br/>לתנועה קדימה</h2></div>
        <div className="cards">{benefits.map((benefit, index) => <article key={benefit.title}><span>0{index + 1}</span><h3>{benefit.title}</h3><p>{benefit.text}</p></article>)}</div>
      </section>
    </main>
    <footer><strong>Clarity</strong><span>נבנה כדי לפנות מקום למחשבה.</span></footer>
  </div>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App/></StrictMode>);
