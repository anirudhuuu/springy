import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { SpringContext } from "./api.ts";
import { BeanGraph } from "./BeanGraph.tsx";
import { isAppMapping } from "./endpoints.ts";

export interface SpringProps {
  spring: Record<string, SpringContext[]>;
}

export function Spring({ spring }: SpringProps) {
  const [appName, setAppName] = useState<string | null>(null);
  const [beanFilter, setBeanFilter] = useState("");
  const [mappingFilter, setMappingFilter] = useState("");

  const apps = useMemo(
    () => Object.values(spring).flatMap((ctxs) => ctxs.filter((c) => c.context.parentId === null)),
    [spring]
  );

  const selectedApp = appName ? apps.find((a) => a.app.name === appName) : apps[0];

  if (!selectedApp) {
    return (
      <div className="empty">
        <strong>No Spring application connected yet.</strong>
        <p>Send a request to your app and return here.</p>
      </div>
    );
  }

  const filteredBeans = selectedApp.beans.filter(
    (b) =>
      beanFilter === "" ||
      b.name.toLowerCase().includes(beanFilter.toLowerCase()) ||
      (b.type ?? "").toLowerCase().includes(beanFilter.toLowerCase()),
  );

  const filteredMappings = selectedApp.mappings.filter(
    (m) =>
      isAppMapping(m) &&
      (mappingFilter === "" ||
      m.patterns.some((p) => p.toLowerCase().includes(mappingFilter.toLowerCase())) ||
      m.handler.toLowerCase().includes(mappingFilter.toLowerCase()))
  );

  const appBeans = selectedApp.beans.filter((b) => b.kind === "application").length;
  const infraBeans = selectedApp.beans.filter((b) => b.kind === "infrastructure").length;

  return (
    <div data-tour="spring" className="spring-view">
      <div className="spring-header">
        <div className="app-selector">
          {apps.length > 1 && (
            <Select value={selectedApp.app.name} onValueChange={(v) => setAppName(v ?? null)} clearable={false}>
              <SelectTrigger size="sm" className="w-56" aria-label="Application"><SelectValue /></SelectTrigger>
              <SelectContent>
                {apps.map((a) => <SelectItem key={a.app.name} value={a.app.name}>{a.app.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>

      <div className="spring-content">
        {/* App metadata card */}
        <section className="app-metadata">
          <h2>{selectedApp.app.name}</h2>
          <div className="metadata-grid">
            <div>
              <strong>Java</strong>
              <span>{selectedApp.app.javaVersion}</span>
            </div>
            <div>
              <strong>Spring Boot</strong>
              <span>{selectedApp.app.springBootVersion ?? "?"}</span>
            </div>
            <div>
              <strong>Spring Framework</strong>
              <span>{selectedApp.app.springFrameworkVersion ?? "?"}</span>
            </div>
            <div>
              <strong>Profiles</strong>
              <span>
                {selectedApp.profiles.active.length
                  ? selectedApp.profiles.active.join(", ")
                  : "(default)"}
              </span>
            </div>
            <div>
              <strong>Beans</strong>
              <span>{selectedApp.beans.length} total</span>
            </div>
            <div>
              <strong>Endpoints</strong>
              <span>{selectedApp.mappings.filter(isAppMapping).length} HTTP</span>
            </div>
          </div>
        </section>

        <section className="beangraph-section">
          <h3>Bean dependency graph</h3>
          <BeanGraph key={selectedApp.app.name} beans={selectedApp.beans} />
        </section>

        {/* Endpoints / Mappings */}
        <section className="endpoints-section">
          <h3>HTTP Endpoints ({filteredMappings.length})</h3>
          <Input
            type="text"
            placeholder="Filter endpoints..."
            value={mappingFilter}
            onChange={(e) => setMappingFilter(e.target.value)}
            className="mb-3 max-w-xs"
          />
          <div className="mappings-list">
            {filteredMappings.length === 0 ? (
              <div className="empty-state">No endpoints match your filter</div>
            ) : (
              filteredMappings.map((m, i) => (
                <div key={i} className="mapping-item">
                  <div className="methods">
                    {m.methods.length === 0 ? (
                      <span className="method">*</span>
                    ) : (
                      m.methods.map((method) => (
                        <span key={method} className={`method ${method.toLowerCase()}`}>
                          {method}
                        </span>
                      ))
                    )}
                  </div>
                  <div className="pattern">
                    {m.patterns.length > 0 ? (
                      m.patterns.map((p, j) => (
                        <code key={j}>{p}</code>
                      ))
                    ) : (
                      <code>*</code>
                    )}
                  </div>
                  <div className="handler">{m.handler}</div>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Beans */}
        <section className="beans-section">
          <h3>Beans ({filteredBeans.length})</h3>
          <div className="bean-stats">
            <span className="stat">
              Application: <strong>{appBeans}</strong>
            </span>
            <span className="stat">
              Framework: <strong>{selectedApp.beans.filter((b) => b.kind === "framework").length}</strong>
            </span>
            <span className="stat">
              Infrastructure: <strong>{infraBeans}</strong>
            </span>
          </div>
          <Input
            type="text"
            placeholder="Filter beans by name or type..."
            value={beanFilter}
            onChange={(e) => setBeanFilter(e.target.value)}
            className="mb-3 max-w-xs"
          />
          <div className="beans-list">
            {filteredBeans.length === 0 ? (
              <div className="empty-state">No beans match your filter</div>
            ) : (
              filteredBeans.map((b, i) => (
                <div key={i} className={`bean-item kind-${b.kind}`}>
                  <div className="bean-name">{b.name}</div>
                  {b.type && <div className="bean-type">{b.type}</div>}
                  <div className="bean-meta">
                    <span className="scope">{b.scope || "singleton"}</span>
                    <span className={`kind ${b.kind}`}>{b.kind}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
