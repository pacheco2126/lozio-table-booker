import { useTranslation } from "react-i18next";
import { Instagram, Facebook } from "lucide-react";
import qbiertoLogo from "@/assets/qbierto-logo.svg";

const Footer = () => {
  const { t } = useTranslation();

  return (
    <footer className="bg-foreground py-12 md:py-16 px-4 pb-24 md:pb-16">
      <div className="max-w-6xl mx-auto">
        <div className="grid md:grid-cols-2 lg:grid-cols-5 gap-10 mb-12">
          <div>
            <h3 className="font-display text-3xl font-bold text-background mb-4">Lo Zio</h3>
            <p className="text-background/60 font-body leading-relaxed mb-6">{t("footer.description")}</p>
            <div className="flex gap-4">
              <a
                href="https://www.instagram.com/loziopizzeria"
                target="_blank"
                rel="noopener noreferrer"
                className="text-background/60 hover:text-primary transition-colors"
                aria-label="Instagram"
              >
                <Instagram className="w-5 h-5" />
              </a>
              <a
                href="https://www.facebook.com/loziopizzeria"
                target="_blank"
                rel="noopener noreferrer"
                className="text-background/60 hover:text-primary transition-colors"
                aria-label="Facebook"
              >
                <Facebook className="w-5 h-5" />
              </a>
            </div>
          </div>
          <div>
            <h4 className="font-display text-lg font-bold text-background mb-4">Lo Zio Tarragona</h4>
            <p className="text-background/60 font-body text-sm leading-relaxed">
              Carrer Reding 32, Tarragona
              <br />
              +34 687 605 647
              <br />
              {t("reservation.locationTarragona.hours")}
            </p>
          </div>
          <div>
            <h4 className="font-display text-lg font-bold text-background mb-4">Lo Zio Arrabassada</h4>
            <p className="text-background/60 font-body text-sm leading-relaxed">
              Carrer Joan Fuster 28, Tarragona
              <br />
              +34 682 239 035
              <br />
              {t("reservation.locationArrabassada.hours")}
            </p>
          </div>
          <div>
            <h4 className="font-display text-lg font-bold text-background mb-4">El Rincón de Lo Zio</h4>
            <p className="text-background/60 font-body text-sm leading-relaxed">
              Carrer dels Castellers 3, Tarragona
              <br />
              {t("footer.rinconHours")}
            </p>
          </div>
          <div>
            <h4 className="font-display text-lg font-bold text-background mb-4">{t("footer.corporate")}</h4>
            <ul className="space-y-2">
              <li>
                <a
                  href="/locales"
                  className="text-background/60 hover:text-primary font-body text-sm transition-colors"
                >
                  {t("footer.ourLocations")}
                </a>
              </li>
              <li>
                <a
                  href="/empleo"
                  className="text-background/60 hover:text-primary font-body text-sm transition-colors"
                >
                  {t("footer.careers")}
                </a>
              </li>
              <li>
                <a
                  href="/faqs"
                  className="text-background/60 hover:text-primary font-body text-sm transition-colors"
                >
                  {t("footer.faqs")}
                </a>
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t border-background/20 pt-8 text-center space-y-2">
          <p className="text-background/40 font-body text-sm">
            {t("footer.copyright", { year: new Date().getFullYear() })}
          </p>
          <a
            href="https://qbierto.es"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 text-background/60 hover:text-background font-body text-xs transition-colors"
          >
            {t("footer.madeWith")}
            <img src={qbiertoLogo} alt="Qbierto" width={91} height={22} className="h-[22px] w-auto" />
          </a>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
