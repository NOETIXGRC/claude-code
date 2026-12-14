---
name: risk-assessment
description: Identify, score and treat information security risks using the Noetix GRC 5×5 risk matrix and register. Use when the user describes a threat, asks "what are our risks", wants a risk register, or needs likelihood/impact scoring.
---

# Risk assessment (Noetix GRC)

## Method
1. **Frame the risk** as *cause → event → consequence*, e.g. "Unpatched VPN appliance (cause) is exploited by ransomware operators (event), encrypting file servers and halting operations for 5+ days (consequence)."
2. **Score the inherent risk** on the 5×5 matrix. Justify each score in one line.

| Score | Likelihood | Impact |
|---|---|---|
| 1 | Rare: under 5% a year | Negligible: no customer or regulatory effect |
| 2 | Unlikely: 5–25% | Minor: limited internal disruption |
| 3 | Possible: 25–50% | Moderate: customer-visible, recoverable within days |
| 4 | Likely: 50–90% | Major: notifiable breach, significant financial loss |
| 5 | Almost certain: over 90% | Severe: existential, regulatory action, long outage |

Ratings: **critical** ≥20, **high** 12–19, **medium** 5–11, **low** ≤4.

3. **Pick a treatment**: mitigate, accept (needs a named approver at the right level), transfer (insurance or contract), or avoid.
4. **Map mitigating controls** with `grc_get_controls` / `grc_crosswalk`. Reference them as `framework:id`, e.g. `iso-27001-2022:8.8`, `essential-eight:E8.6`.
5. **Estimate the residual** likelihood and impact after the controls are in place.
6. **Save** with `grc_risk_add`. Every risk needs an owner and, unless accepted, a due date.

## Good practice
- One risk per entry. Do not merge unrelated scenarios.
- Use current threat context: ransomware, BEC/phishing, credential stuffing, supply chain, cloud misconfiguration, insider threats.
- Critical or high risks with treatment `accept` must go to an executive. Say so.
- Review: `grc_risk_list` with `min_score: 12` gives the executive watch list.
