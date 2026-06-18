import os
import time
import requests
from urllib.parse import urlparse

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC
from webdriver_manager.chrome import ChromeDriverManager

# Configuración básica
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DEST_FOLDER = os.path.join(BASE_DIR, "descargas_resoluciones")
URL_LISTADO = "https://jurisprudencia.tsj.bo/resoluciones/simple"
MAX_DESCARGAS = 5  # ajusta si quieres más o menos

# Crear carpeta destino
os.makedirs(DEST_FOLDER, exist_ok=True)


def _init_driver() -> webdriver.Chrome:
    options = Options()
    options.add_argument("--headless=new")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    service = Service(ChromeDriverManager().install())
    return webdriver.Chrome(service=service, options=options)


def _cookies_to_requests(driver) -> dict:
    return {c["name"]: c["value"] for c in driver.get_cookies()}


def _nombre_archivo_desde_url(url: str, idx: int) -> str:
    parsed = urlparse(url)
    base = os.path.basename(parsed.path) or f"resolucion_{idx}.pdf"
    if not base.lower().endswith(".pdf"):
        base = f"resolucion_{idx}.pdf"
    return base


def _descargar_pdf(pdf_url: str, cookies: dict, idx: int) -> str:
    nombre = _nombre_archivo_desde_url(pdf_url, idx)
    destino = os.path.join(DEST_FOLDER, nombre)
    resp = requests.get(pdf_url, cookies=cookies, stream=True, timeout=60)
    resp.raise_for_status()
    with open(destino, "wb") as f:
        for chunk in resp.iter_content(chunk_size=8192):
            if chunk:
                f.write(chunk)
    return destino


def main():
    driver = _init_driver()
    wait = WebDriverWait(driver, 25)
    try:
        driver.get(URL_LISTADO)
        # Esperar a que estén presentes los enlaces "Ver resolución" (insensible a mayúsculas/acentos)
        xpath_link = (
            '//a[contains(translate(normalize-space(.),'
            '"ÁÉÍÓÚÜáéíóúüÑñ", "AEIOUUAEOUUNN"),'
            '"VER RESOLUCION")]'
        )
        try:
            wait.until(EC.presence_of_all_elements_located((By.XPATH, xpath_link)))
        except Exception:
            # Intento de rescate: scroll y esperar de nuevo
            driver.execute_script("window.scrollTo(0, document.body.scrollHeight);")
            time.sleep(2)
            wait.until(EC.presence_of_all_elements_located((By.XPATH, xpath_link)))

        enlaces = driver.find_elements(By.XPATH, xpath_link)
        print(f"Se encontraron {len(enlaces)} resoluciones.")

        cookies_requests = _cookies_to_requests(driver)

        for idx, enlace in enumerate(enlaces[:MAX_DESCARGAS], start=1):
            try:
                href = enlace.get_attribute("href")
                if not href:
                    print(f"[{idx}] Enlace sin href, se omite.")
                    continue

                # Ir a la página de la resolución
                driver.execute_script("window.open(arguments[0], '_blank');", href)
                driver.switch_to.window(driver.window_handles[-1])

                # Esperar link al PDF (asumimos anchor con .pdf en href o texto 'Click aquí')
                try:
                    wait.until(
                        EC.presence_of_element_located(
                            (By.XPATH, '//a[contains(@href,".pdf")] | //a[contains(.,"Click aquí")]')
                        )
                    )
                except Exception:
                    print(f"[{idx}] No se encontró link al PDF en {href}")
                    driver.close()
                    driver.switch_to.window(driver.window_handles[0])
                    continue

                pdf_link = None
                for a in driver.find_elements(By.TAG_NAME, "a"):
                    h = a.get_attribute("href") or ""
                    if h.lower().endswith(".pdf"):
                        pdf_link = h
                        break
                    if "click aquí" in (a.text or "").lower():
                        pdf_link = h
                        break

                if not pdf_link:
                    print(f"[{idx}] No se detectó enlace PDF en {href}")
                    driver.close()
                    driver.switch_to.window(driver.window_handles[0])
                    continue

                # Descargar con requests usando cookies de la sesión
                destino = _descargar_pdf(pdf_link, cookies_requests, idx)
                print(f"[{idx}] Descargado: {destino}")

                # Cerrar pestaña y volver
                driver.close()
                driver.switch_to.window(driver.window_handles[0])
                time.sleep(0.5)

            except Exception as e:
                print(f"[{idx}] Error al descargar: {e}")
                # Cerrar pestaña si quedó abierta
                if len(driver.window_handles) > 1:
                    driver.close()
                    driver.switch_to.window(driver.window_handles[0])

    finally:
        driver.quit()


if __name__ == "__main__":
    main()
