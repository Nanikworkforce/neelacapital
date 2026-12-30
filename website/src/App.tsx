import Header from './components/site/Header'
import Hero from './components/site/Hero'
import About from './components/site/About'
import Services from './components/site/Services'
import Homes from './components/site/Homes'
import Clients from './components/site/Clients'
import Contact from './components/site/Contact'
import Footer from './components/site/Footer'

export default function App() {
  return (
    <>
      <a href="#main" className="skip">Skip to content</a>
      <Header />
      <main id="main">
        <Hero />
        <About />
        <Services />
        <Homes />
        <Clients />
        <Contact />
      </main>
      <Footer />
    </>
  )
}
