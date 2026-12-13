# NetReplay CI Execution Report

**Suite Name**: Standard Application Failure Regression Suite  
**Overall Decision**: ✅ **PASSED**  
**Exit Code**: `0`  
**Started At**: `2026-12-13T04:27:22.704Z`  
**Finished At**: `2026-12-13T04:27:27.102Z` (4.4s total)  
**Engine / API Version**: `2.12.0`  

---

## 1. Scenario Execution & Policy Summary

| # | Scenario | Role | Trials | Duration | Median Latency | Error Rate | Outcome | Cleanup | Status |
| :-: | :--- | :---: | :-: | :-: | :-: | :-: | :---: | :---: | :---: |
| 1 | `clean_baseline`<br><small>Clean Proxy Baseline (Sanity Check)</small> | Blocking | 10 | 0.88s | 3.2ms | 0.0% | completed | Cleaned | **✅ PASS** |
| 2 | `added_latency`<br><small>Downstream Added Latency Resilience (+150ms)</small> | Blocking | 10 | 2.58s | 153.7ms | 0.0% | completed | Cleaned | **✅ PASS** |
| 3 | `connection_reset`<br><small>TCP Connection Reset Reproduction</small> | Blocking | 8 | 0.72s | 6.0ms | 100.0% | completed | Cleaned | **✅ PASS** |

## 2. Policy Violations & Regression Findings

> [!NOTE]  
> All evaluated scenarios satisfied their configured regression and expected-outcome policies.

## 5. Scientific Causal Analysis & Disclaimer

> [!IMPORTANT]  
> **Correlation vs Proven Causation**: Empirical regression detection records observed metric variations between recorded runs. In complex networked environments, network jitter, target garbage collection pauses, and host scheduling variations can contribute to latency increases. Single-cause attribution requires controlled baseline ablation and failure minimization.
