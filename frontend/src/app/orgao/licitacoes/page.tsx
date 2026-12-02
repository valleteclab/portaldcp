import { redirect } from "next/navigation"

// Uma lista só (01/12/2026): as contratações aparecem em "Processos", filtradas pelo tipo. Endereço mantido para link antigo.
export default function Page() {
  redirect("/orgao/processo?tipo=CONTRATACAO")
}
