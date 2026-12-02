import { redirect } from "next/navigation"

// Lista antiga da fase interna: substituída pela lista "Processos". Endereço mantido para link antigo.
export default function Page() {
  redirect("/orgao/processo?tipo=CONTRATACAO")
}
