import { redirect } from "next/navigation"

// Painel antigo de processos licitatórios: substituído pela lista "Processos" e por "Andamento". Endereço mantido para link antigo.
export default function Page() {
  redirect("/orgao/processo?tipo=CONTRATACAO")
}
