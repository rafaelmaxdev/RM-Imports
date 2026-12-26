import { useState, useEffect } from "react";
import { checkAdminAccess, type AdminAccess } from "./lib/adminAccess";
import { supabase } from "./lib/supabase";

export default function AdminGate({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<AdminAccess | "checking">("checking");
  const [attempt, setAttempt] = useState(0);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [erro, setErro] = useState("");

  useEffect(() => {
    // INITIAL_SESSION also covers users who were already signed in when the page loaded.
    let pending: AbortController | undefined;
    let userId: string | undefined;
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      pending?.abort();
      if (!session) {
        userId = undefined;
        setStatus("login");
        return;
      }

      if (userId !== session.user.id) setStatus("checking");
      userId = session.user.id;
      const request = new AbortController();
      pending = request;
      void checkAdminAccess(session.access_token, request.signal).then(result => {
        if (!request.signal.aborted) setStatus(result);
      });
    });

    return () => {
      pending?.abort();
      listener.subscription.unsubscribe();
    };
  }, [attempt]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErro("");

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setErro("Email ou senha inválidos");
  }

  if (status === "checking") {
    return <div className="text-center py-16 text-text-muted text-lg">Verificando...</div>;
  }

  if (status === "denied" || status === "unavailable") {
    const unavailable = status === "unavailable";
    return (
      <div className="flex justify-center items-center min-h-[60vh] px-4">
        <div className="bg-card-bg p-8 rounded-md shadow-card text-center max-w-sm w-full">
          <h2 className="text-xl text-primary mb-2">
            {unavailable ? "Não foi possível verificar o acesso" : "Acesso Negado"}
          </h2>
          <p className="text-sm text-text-muted mb-6">
            {unavailable ? "Confira sua conexão e tente novamente." : "Sua conta não possui permissão de administrador."}
          </p>
          {unavailable && (
            <button
              onClick={() => setAttempt(n => n + 1)}
              className="mb-2 w-full py-3 text-base font-semibold bg-primary text-white rounded-md cursor-pointer"
            >
              Tentar novamente
            </button>
          )}
          <button
            onClick={() => supabase.auth.signOut()}
            className="w-full py-3 text-base font-semibold bg-accent text-white rounded-md cursor-pointer transition-opacity hover:opacity-90"
          >
            Sair
          </button>
        </div>
      </div>
    );
  }

  if (status === "login") {
    return (
      <div className="flex justify-center items-center min-h-[60vh] px-4">
        <div className="bg-card-bg p-8 rounded-md shadow-card text-center max-w-sm w-full">
          <h2 className="text-xl text-primary mb-2">Acesso Restrito</h2>
          <p className="text-sm text-text-muted mb-6">Faça login para gerenciar produtos.</p>
          <form onSubmit={handleSubmit}>
            <input
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setErro("");
              }}
              placeholder="Email"
              required
              autoFocus
              className="w-full px-3 py-2.5 text-base border border-border rounded-md"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setErro("");
              }}
              placeholder="Senha"
              required
              className="w-full px-3 py-2.5 text-base border border-border rounded-md mt-2"
            />
            {erro && <span className="block mt-2 text-accent text-sm">{erro}</span>}
            <button
              type="submit"
              className="mt-3 w-full py-3 text-base font-semibold bg-accent text-white rounded-md cursor-pointer transition-opacity hover:opacity-90"
            >
              Entrar
            </button>
          </form>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
