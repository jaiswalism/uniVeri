import React, { useState, useEffect } from "react";
import React, { useState, useEffect, useRef } from "react";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { ethers } from "ethers";
import {
  QrCode,
  ShieldCheck,
  CheckCircle,
  XCircle,
  AlertTriangle,
  FileText,
  Search,
  RefreshCw,
  Eye,
  CheckSquare,
  Square,
  Lock,
  ExternalLink,
  Layers,
  AlertCircle,
  Hash,
  Database,
  Smartphone,
  Copy,
  Check,
  Upload,
  Radio,
  Sliders,
  Send,
  UserCheck,
  ArrowRight,
} from "lucide-react";
import {
  QRVerifier,
  TrustedAllowlist,
  VerificationVerdict,
  IRegistryContractCaller,
  EthersRegistryCaller,
} from "../../verifier/qr-verifier";
import {
  SRMISTCertificateClaims,
  validateSRMISTClaims,
  canonicalizeClaims,
  hashClaimsLeaf,
} from "../../core/srmist-claims";
import { RFC6962Tree } from "../../core/rfc6962-merkle";
import { RFC6962Tree, getExpectedProofLength } from "../../core/rfc6962-merkle";
import { encodeQRPayload, decodeQRPayload } from "../../core/qr-transport";

const TRUSTED_ALLOWLIST: TrustedAllowlist = {
  trustedNetworks: {
    "1337": {
      registryAddress: "0x1234567890abcdef1234567890abcdef12345678",
      rpcGatewayUrl: "https://rpc.univeri.edu",
      rpcGatewayUrl: "http://127.0.0.1:8545",
      institutionName: "SRM Institute of Science and Technology (SRMIST)",
    },
  },
};

const DEFAULT_SRMIST_STUDENT: SRMISTCertificateClaims = {
  studentName: "Alice Alexandra Smith",
  registrationNumber: "RA2211003010123",
  degree: "B.Tech in Computer Science and Engineering",
  graduationYear: 2026,
  cgpa: "8.85",
};

export type PortalTab = "verifier" | "issuance_studio";

export type SimulationScenario =
  | "GENUINE"
  | "TAMPERED_PARCHMENT_CGPA"
  | "MUTATED_QR_PROOF"
  | "INDIVIDUALLY_REVOKED"
  | "BATCH_REVOKED"
  | "COMPROMISED_KEY_QUARANTINED"
  | "REISSUED_BATCH_CONTINUITY"
  | "HISTORICALLY_VALIDATED"
  | "UNTRUSTED_REGISTRY";

export const QRVerificationPortal: React.FC = () => {
  const [portalTab, setPortalTab] = useState<PortalTab>("verifier");
  const [activeScenario, setActiveScenario] = useState<SimulationScenario>("GENUINE");
  const [useLiveRPC, setUseLiveRPC] = useState<boolean>(false);
  const [rpcUrl, setRpcUrl] = useState<string>("http://127.0.0.1:8545");
  const [contractAddress, setContractAddress] = useState<string>("0x1234567890abcdef1234567890abcdef12345678");

  // QR & Payload State
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [urlHashPayload, setUrlHashPayload] = useState<string>("");
  const [rawHashInput, setRawHashInput] = useState<string>("");
  const [copied, setCopied] = useState<boolean>(false);
  const [manualInput, setManualInput] = useState<string>("");

  // Physical cross-check verification state
  // Physical Cross-Check State
  const [physicalNameChecked, setPhysicalNameChecked] = useState<boolean>(false);
  const [physicalRegChecked, setPhysicalRegChecked] = useState<boolean>(false);
  const [physicalDegreeChecked, setPhysicalDegreeChecked] = useState<boolean>(false);
  const [physicalYearChecked, setPhysicalYearChecked] = useState<boolean>(false);
  const [physicalCgpaChecked, setPhysicalCgpaChecked] = useState<boolean>(false);
  const [dimension3State, setDimension3State] = useState<"PENDING" | "MATCHED" | "MISMATCH">("PENDING");

  // Physical parchment text for comparison
  // Physical parchment text
  const [parchmentCgpa, setParchmentCgpa] = useState<string>("8.85");
  const [parchmentName, setParchmentName] = useState<string>("Alice Alexandra Smith");

  // Verification results
  // Verdict
  const [verdict, setVerdict] = useState<VerificationVerdict | null>(null);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);

  // Generate payload and execute verification whenever scenario changes
  // Registrar Studio State
  const [cohortSize, setCohortSize] = useState<number>(100);
  const [cohortLeaves, setCohortLeaves] = useState<Uint8Array[]>([]);
  const [generatedTree, setGeneratedTree] = useState<RFC6962Tree | null>(null);
  const [selectedStudentIndex, setSelectedStudentIndex] = useState<number>(0);
  const [customStudentName, setCustomStudentName] = useState<string>("Alice Alexandra Smith");
  const [customStudentCgpa, setCustomStudentCgpa] = useState<string>("8.85");

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Initialize and check for window.location.hash on mount
  useEffect(() => {
    generateAndVerifyScenario(activeScenario);
  }, [activeScenario]);
    if (window.location.hash && window.location.hash.length > 5) {
      const hashContent = window.location.hash.substring(1);
      setManualInput(hashContent);
      verifyArbitraryPayload(hashContent);
    } else {
      generateAndVerifyScenario(activeScenario);
    }
  }, []);

  // Update scenario
  useEffect(() => {
    if (!useLiveRPC) {
      generateAndVerifyScenario(activeScenario);
    }
  }, [activeScenario, useLiveRPC]);

  const generateAndVerifyScenario = async (scenario: SimulationScenario) => {
    setIsVerifying(true);
    // Reset visual inspection checklist
    setPhysicalNameChecked(false);
    setPhysicalRegChecked(false);
    setPhysicalDegreeChecked(false);
    setPhysicalYearChecked(false);
    setPhysicalCgpaChecked(false);
    setDimension3State("PENDING");
    resetInspection();

    const registryAddress =
    const registryAddr =
      scenario === "UNTRUSTED_REGISTRY"
        ? "0xdeaddeaddeaddeaddeaddeaddeaddeaddeaddead"
        : "0x1234567890abcdef1234567890abcdef12345678";

    const chainId = 1337;
    const batchId = "0x" + "aa".repeat(32);
    const replacementBatchId = "0x" + "bb".repeat(32);
    const registrarAddress = "0x" + "11".repeat(20);
    const newRegistrarAddress = "0x" + "22".repeat(20);

    // Setup student claims
    const studentClaims: SRMISTCertificateClaims = { ...DEFAULT_SRMIST_STUDENT };

    if (scenario === "TAMPERED_PARCHMENT_CGPA") {
      // Physical paper has forged 9.95, but QR has authentic 8.85
      setParchmentCgpa("9.95");
      setParchmentName("Alice Alexandra Smith");
    } else {
      setParchmentCgpa("8.85");
      setParchmentName("Alice Alexandra Smith");
    }

    // Build Merkle tree for cohort N=1000
    const leaves: Uint8Array[] = [];
    const targetLeaf = hashClaimsLeaf(studentClaims);
    leaves.push(targetLeaf);
    for (let i = 1; i < 1000; i++) {
      leaves.push(hashClaimsLeaf({ ...studentClaims, studentName: `Student ${i}`, cgpa: "8.00" }));
    }
    const tree = new RFC6962Tree(leaves);
    const proof0 = tree.getProof(0);

    let siblingProof = [...proof0.proof];
    if (scenario === "MUTATED_QR_PROOF") {
      // Flip bit in sibling hash
      siblingProof[0] = new Uint8Array(siblingProof[0]);
      siblingProof[0][0] ^= 0xff;
    }

    // Encode transport envelope
    const encodedPayload = encodeQRPayload({
      chainId,
      registryAddress,
      registryAddress: registryAddr,
      batchId,
      leafIndex: 0,
      cohortSize: 1000,
      claims: studentClaims,
      proof: siblingProof,
    });

    const fullUrl = `https://univeri.edu/verify#${encodedPayload}`;
    setUrlHashPayload(fullUrl);
    setRawHashInput(encodedPayload);
    setManualInput(encodedPayload);

    // Generate scannable QR Code image (Version 21, Level M)
    try {
      const dataUri = await QRCode.toDataURL(fullUrl, {
        errorCorrectionLevel: "M",
        margin: 4,
        scale: 4,
        color: {
          dark: "#0f172a",
          light: "#ffffff",
        },
      });
      setQrDataUrl(dataUri);
    } catch (e) {
      console.error("QR Code generation error:", e);
    await renderQrImage(fullUrl);

    // Caller: Either Live EVM JSON-RPC or Mock Registry
    let caller: IRegistryContractCaller;
    if (useLiveRPC) {
      try {
        const provider = new ethers.JsonRpcProvider(rpcUrl);
        caller = new EthersRegistryCaller(contractAddress, provider);
      } catch (e) {
        console.warn("Live RPC init failed, falling back to simulation:", e);
        caller = createMockCaller(scenario, tree, batchId, replacementBatchId, registrarAddress, newRegistrarAddress);
      }
    } else {
      caller = createMockCaller(scenario, tree, batchId, replacementBatchId, registrarAddress, newRegistrarAddress);
    }

    // Configure Mock Registry State according to scenario
    const mockRegistryCaller: IRegistryContractCaller = {
    const verifier = new QRVerifier(TRUSTED_ALLOWLIST);
    const res = await verifier.verify(encodedPayload, caller);
    setVerdict(res);
    setIsVerifying(false);
  };

  const createMockCaller = (
    scenario: SimulationScenario,
    tree: RFC6962Tree,
    batchId: string,
    replacementBatchId: string,
    registrarAddress: string,
    newRegistrarAddress: string
  ): IRegistryContractCaller => {
    return {
      getBatch: async (bId: string) => {
        if (scenario === "REISSUED_BATCH_CONTINUITY" && bId.toLowerCase() === replacementBatchId.toLowerCase()) {
          return {
            merkleRoot: tree.getRootHex(),
            issuer: newRegistrarAddress,
            registeredAtBlock: 300,
            credentialCount: 1000,
            isRevoked: false,
          };
        }
        return {
          merkleRoot: tree.getRootHex(),
          issuer: registrarAddress,
          registeredAtBlock: scenario === "HISTORICALLY_VALIDATED" ? 50 : 150,
          credentialCount: 1000,
          isRevoked: scenario === "BATCH_REVOKED",
        };
      },
      isCertificateRevoked: async (bId: string, leafHash: string) => {
        if (scenario === "INDIVIDUALLY_REVOKED") return true;
        if (scenario === "REISSUED_BATCH_CONTINUITY" && bId.toLowerCase() === batchId.toLowerCase()) {
          return false;
        }
        return false;
      },
      isRegistrarAuthorized: async (reg: string) => {
        if (scenario === "HISTORICALLY_VALIDATED") return false;
        if (scenario === "COMPROMISED_KEY_QUARANTINED") return false;
        return true;
      },
      getRegistrarInvalidationBlock: async (reg: string) => {
        if (scenario === "COMPROMISED_KEY_QUARANTINED") return 100; // Batch was registered at 150 >= 100
        if (scenario === "COMPROMISED_KEY_QUARANTINED") return 100;
        return 0;
      },
      getRegistrarDeauthorizationBlock: async (reg: string) => {
        if (scenario === "HISTORICALLY_VALIDATED") return 100; // Batch registered at 50 < 100
        if (scenario === "HISTORICALLY_VALIDATED") return 100;
        return 0;
      },
      getSupersededBatchId: async (bId: string) => {
        if (scenario === "REISSUED_BATCH_CONTINUITY") return replacementBatchId;
        return "0x" + "00".repeat(32);
      },
    };
  };

    // Execute Client-Side Verifier Flow
    const verifier = new QRVerifier(TRUSTED_ALLOWLIST);
    const res = await verifier.verify(encodedPayload, mockRegistryCaller);
    setVerdict(res);
  const renderQrImage = async (content: string) => {
    try {
      const dataUri = await QRCode.toDataURL(content, {
        errorCorrectionLevel: "M",
        margin: 4,
        scale: 4,
        color: { dark: "#0f172a", light: "#ffffff" },
      });
      setQrDataUrl(dataUri);
    } catch (e) {
      console.error("QR Code generation error:", e);
    }
  };

  const resetInspection = () => {
    setPhysicalNameChecked(false);
    setPhysicalRegChecked(false);
    setPhysicalDegreeChecked(false);
    setPhysicalYearChecked(false);
    setPhysicalCgpaChecked(false);
    setDimension3State("PENDING");
  };

  // Verify custom or decoded payload
  const verifyArbitraryPayload = async (payloadString: string) => {
    setIsVerifying(true);
    resetInspection();
    try {
      let caller: IRegistryContractCaller;
      if (useLiveRPC) {
        const provider = new ethers.JsonRpcProvider(rpcUrl);
        caller = new EthersRegistryCaller(contractAddress, provider);
      } else {
        // Build mock that satisfies matching root
        const decoded = decodeQRPayload(payloadString);
        caller = {
          getBatch: async () => ({
            merkleRoot: "0x" + Buffer.from(RFC6962Tree.computeRoot(hashClaimsLeaf(decoded.claims), decoded.leafIndex, decoded.cohortSize, decoded.proof)).toString("hex"),
            issuer: "0x1111111111111111111111111111111111111111",
            registeredAtBlock: 100,
            credentialCount: decoded.cohortSize,
            isRevoked: false,
          }),
          isCertificateRevoked: async () => false,
          isRegistrarAuthorized: async () => true,
          getRegistrarInvalidationBlock: async () => 0,
          getRegistrarDeauthorizationBlock: async () => 0,
          getSupersededBatchId: async () => "0x" + "00".repeat(32),
        };
      }

      const verifier = new QRVerifier(TRUSTED_ALLOWLIST);
      const res = await verifier.verify(payloadString, caller);
      setVerdict(res);
      if (res.claims) {
        setParchmentName(res.claims.studentName);
        setParchmentCgpa(res.claims.cgpa);
      }
      await renderQrImage(payloadString.includes("#") ? payloadString : `https://univeri.edu/verify#${payloadString}`);
    } catch (err: any) {
      setVerdict({
        dimension1Crypto: "INVALID_PROOF",
        dimension2Ledger: "BATCH_NOT_FOUND",
        dimension3Physical: "PENDING",
        error: err.message,
      });
    }
    setIsVerifying(false);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(urlHashPayload);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  // Upload and decode QR Code from image using jsQR
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, img.width, img.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height);

        if (code && code.data) {
          setManualInput(code.data);
          verifyArbitraryPayload(code.data);
        } else {
          alert("Could not detect a valid QR Code in the uploaded image. Please ensure good lighting and contrast.");
        }
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  };

  // Registrar Batch Generator (CUJ 1)
  const handleGenerateCohort = async () => {
    const size = Math.min(Math.max(cohortSize, 2), 1000);
    const leaves: Uint8Array[] = [];

    const firstStudent: SRMISTCertificateClaims = {
      studentName: customStudentName || "Alice Alexandra Smith",
      registrationNumber: "RA2211003010123",
      degree: "B.Tech in Computer Science and Engineering",
      graduationYear: 2026,
      cgpa: customStudentCgpa || "8.85",
    };
    leaves.push(hashClaimsLeaf(firstStudent));

    for (let i = 1; i < size; i++) {
      const c: SRMISTCertificateClaims = {
        studentName: `SRMIST Candidate ${i + 1}`,
        registrationNumber: `RA221100301${(i + 100).toString().padStart(4, "0")}`,
        degree: "B.Tech in Computer Science and Engineering",
        graduationYear: 2026,
        cgpa: (7.5 + (i % 250) / 100).toFixed(2),
      };
      leaves.push(hashClaimsLeaf(c));
    }

    const tree = new RFC6962Tree(leaves);
    setCohortLeaves(leaves);
    setGeneratedTree(tree);
    setSelectedStudentIndex(0);
  };

  const handleSelectGraduateForInspection = async (idx: number) => {
    if (!generatedTree) return;
    setSelectedStudentIndex(idx);
    const proof = generatedTree.getProof(idx);

    const studentClaims: SRMISTCertificateClaims =
      idx === 0
        ? {
            studentName: customStudentName,
            registrationNumber: "RA2211003010123",
            degree: "B.Tech in Computer Science and Engineering",
            graduationYear: 2026,
            cgpa: customStudentCgpa,
          }
        : {
            studentName: `SRMIST Candidate ${idx + 1}`,
            registrationNumber: `RA221100301${(idx + 100).toString().padStart(4, "0")}`,
            degree: "B.Tech in Computer Science and Engineering",
            graduationYear: 2026,
            cgpa: (7.5 + (idx % 250) / 100).toFixed(2),
          };

    const encoded = encodeQRPayload({
      chainId: 1337,
      registryAddress: "0x1234567890abcdef1234567890abcdef12345678",
      batchId: "0x" + "aa".repeat(32),
      leafIndex: idx,
      cohortSize: generatedTree.getLeafCount(),
      claims: studentClaims,
      proof: proof.proof,
    });

    setManualInput(encoded);
    setPortalTab("verifier");
    await verifyArbitraryPayload(encoded);
  };

  const allCheckboxesChecked =
    physicalNameChecked &&
    physicalRegChecked &&
    physicalDegreeChecked &&
    physicalYearChecked &&
    physicalCgpaChecked;

  const handleConfirmMatch = () => {
    setDimension3State("MATCHED");
  };

  const handleFlagMismatch = () => {
    setDimension3State("MISMATCH");
  };

  return (
    <div style={{ maxWidth: "1400px", margin: "0 auto", padding: "1.5rem 0", display: "flex", flexDirection: "column", gap: "2rem" }}>
      {/* Banner / Header */}
      {/* Navigation Mode Header */}
      <div className="glass-card glass-card-glow" style={{ padding: "1.75rem 2rem", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1.5rem" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "0.35rem" }}>
            <span className="badge badge-c2">Architecture Extension</span>
            <span className="badge badge-d">Hyperledger Besu EVM</span>
            <span className="badge badge-success">Zero Gas Verification</span>
            <span className="badge badge-success">Zero Gas Client Proofs</span>
          </div>
          <h1 style={{ fontSize: "1.75rem", fontWeight: 800, letterSpacing: "-0.03em" }}>
            Merkle Batch Publication & QR-Based Individual Verification
            SRMIST Merkle Batch Publication & QR Verification System
          </h1>
          <p style={{ color: "var(--text-secondary)", fontSize: "0.925rem", maxWidth: "850px", marginTop: "0.25rem" }}>
            Self-contained client-side verification of SRMIST diplomas. RFC 6962 / RFC 8785 canonical proofs are packed into a binary CBOR + DEFLATE QR code, verified in-browser with zero gas and cross-checked against physical parchment.
            An applied, production-oriented implementation of the uniVeri design specification. Encodes RFC 6962 / RFC 8785 canonical proofs into compact binary QR codes, performs zero-gas in-browser verification, and enforces physical visual inspection.
          </p>
        </div>

        {/* Live Scenario Selector */}
        <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", minWidth: "260px" }}>
          <label style={{ fontSize: "0.8rem", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
            Test Critical User Journeys (CUJs):
          </label>
          <select
            value={activeScenario}
            onChange={(e) => setActiveScenario(e.target.value as SimulationScenario)}
            style={{
              background: "rgba(16, 21, 34, 0.9)",
              color: "#fff",
              border: "1px solid var(--border-glow)",
              borderRadius: "var(--radius-sm)",
              padding: "0.6rem 0.85rem",
              fontSize: "0.875rem",
              fontWeight: 600,
              cursor: "pointer",
            }}
        {/* Mode Switcher */}
        <div style={{ display: "flex", gap: "0.5rem", background: "rgba(16, 21, 34, 0.7)", padding: "0.4rem", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
          <button
            className={`nav-tab-btn ${portalTab === "verifier" ? "active" : ""}`}
            onClick={() => setPortalTab("verifier")}
          >
            <option value="GENUINE">CUJ 2: Genuine SRMIST Credential</option>
            <option value="TAMPERED_PARCHMENT_CGPA">CUJ 3: Tampered Physical Diploma (Forged CGPA)</option>
            <option value="MUTATED_QR_PROOF">Negative: Mutated Sibling Hash (Invalid Proof)</option>
            <option value="INDIVIDUALLY_REVOKED">CUJ 4: Individually Revoked Leaf</option>
            <option value="BATCH_REVOKED">CUJ 4: Administrative Batch Revoked</option>
            <option value="COMPROMISED_KEY_QUARANTINED">AUDIT-11: Compromised Key Quarantine Cordon</option>
            <option value="REISSUED_BATCH_CONTINUITY">AUDIT-16: Reissued Batch via EIP-712</option>
            <option value="HISTORICALLY_VALIDATED">AUDIT-18: Pre-Deauthorization Historical Valid</option>
            <option value="UNTRUSTED_REGISTRY">Security: Untrusted Contract Allowlist Rejection</option>
          </select>
            <ShieldCheck size={16} /> Evaluator Verifier (CUJ 2/3)
          </button>
          <button
            className={`nav-tab-btn ${portalTab === "issuance_studio" ? "active" : ""}`}
            onClick={() => setPortalTab("issuance_studio")}
          >
            <QrCode size={16} /> Registrar Batch Issuance (CUJ 1)
          </button>
        </div>
      </div>

      {/* Grid: 3 Evaluation Dimensions */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "1.25rem" }}>
        {/* Dimension 1: Cryptographic Proof */}
        <div className="glass-card" style={{ padding: "1.5rem", borderTop: verdict?.dimension1Crypto === "VALID" ? "4px solid #10b981" : "4px solid #f43f5e" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
            <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
              Dimension 1
            </span>
            <span className={`badge ${verdict?.dimension1Crypto === "VALID" ? "badge-success" : "badge-danger"}`}>
              {verdict?.dimension1Crypto === "VALID" ? "VALID" : "INVALID_PROOF"}
            </span>
          </div>
          <h3 style={{ fontSize: "1.1rem", fontWeight: 700, display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <ShieldCheck size={20} color={verdict?.dimension1Crypto === "VALID" ? "#10b981" : "#f43f5e"} />
            Cryptographic Proof
          </h3>
          <p style={{ fontSize: "0.825rem", color: "var(--text-secondary)", marginTop: "0.4rem" }}>
            RFC 6962 SHA-256 root recalculation climbing tree with 10 sibling hashes from QR payload.
          </p>
          <div style={{ marginTop: "1rem", fontSize: "0.75rem", fontFamily: "var(--font-mono)", background: "rgba(0,0,0,0.3)", padding: "0.6rem", borderRadius: "var(--radius-sm)" }}>
            <div>Root: {verdict?.recomputedRootHex ? `${verdict.recomputedRootHex.slice(0, 18)}...` : "Calculating..."}</div>
            <div>Cohort Size: N = 1,000 | Proof Length: 10</div>
          </div>
        </div>
      {portalTab === "verifier" ? (
        <>
          {/* Controls Bar: Ingestion, Image Upload, Live vs Sim Switch */}
          <div className="glass-card" style={{ padding: "1.25rem 1.75rem", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "1rem" }}>
            {/* Live RPC vs Simulation Toggle */}
            <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <input
                  type="checkbox"
                  id="live-rpc-toggle"
                  checked={useLiveRPC}
                  onChange={(e) => setUseLiveRPC(e.target.checked)}
                />
                <label htmlFor="live-rpc-toggle" style={{ fontSize: "0.85rem", fontWeight: 700, cursor: "pointer", color: useLiveRPC ? "#34d399" : "var(--text-secondary)" }}>
                  {useLiveRPC ? "Live EVM Gateway Active" : "Interactive Simulation Mode"}
                </label>
              </div>

        {/* Dimension 2: Ledger Status */}
        <div className="glass-card" style={{ padding: "1.5rem", borderTop: verdict?.dimension2Ledger === "ACTIVE" ? "4px solid #10b981" : "4px solid #f59e0b" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
            <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
              Dimension 2
            </span>
            <span className={`badge ${verdict?.dimension2Ledger === "ACTIVE" ? "badge-success" : "badge-danger"}`}>
              {verdict?.dimension2Ledger}
            </span>
              {!useLiveRPC ? (
                <select
                  value={activeScenario}
                  onChange={(e) => setActiveScenario(e.target.value as SimulationScenario)}
                  style={{
                    background: "rgba(16, 21, 34, 0.9)",
                    color: "#fff",
                    border: "1px solid var(--border-glow)",
                    borderRadius: "var(--radius-sm)",
                    padding: "0.5rem 0.75rem",
                    fontSize: "0.825rem",
                    fontWeight: 600,
                  }}
                >
                  <option value="GENUINE">CUJ 2: Genuine SRMIST Credential</option>
                  <option value="TAMPERED_PARCHMENT_CGPA">CUJ 3: Tampered Physical Parchment (Forged CGPA)</option>
                  <option value="MUTATED_QR_PROOF">Negative: Mutated Sibling Hash (Invalid Proof)</option>
                  <option value="INDIVIDUALLY_REVOKED">CUJ 4: Individually Revoked Leaf</option>
                  <option value="BATCH_REVOKED">CUJ 4: Administrative Batch Revoked</option>
                  <option value="COMPROMISED_KEY_QUARANTINED">AUDIT-11: Compromised Key Quarantine Cordon</option>
                  <option value="REISSUED_BATCH_CONTINUITY">AUDIT-16: Reissued Batch via EIP-712</option>
                  <option value="HISTORICALLY_VALIDATED">AUDIT-18: Pre-Deauthorization Historical Valid</option>
                  <option value="UNTRUSTED_REGISTRY">Security: Untrusted Contract Allowlist Rejection</option>
                </select>
              ) : (
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  <input
                    type="text"
                    value={rpcUrl}
                    onChange={(e) => setRpcUrl(e.target.value)}
                    placeholder="RPC URL (http://127.0.0.1:8545)"
                    style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--border-color)", padding: "0.4rem 0.6rem", color: "#fff", borderRadius: "var(--radius-sm)", fontSize: "0.8rem", width: "220px" }}
                  />
                  <input
                    type="text"
                    value={contractAddress}
                    onChange={(e) => setContractAddress(e.target.value)}
                    placeholder="Contract Address (0x...)"
                    style={{ background: "rgba(0,0,0,0.3)", border: "1px solid var(--border-color)", padding: "0.4rem 0.6rem", color: "#fff", borderRadius: "var(--radius-sm)", fontSize: "0.8rem", width: "240px" }}
                  />
                </div>
              )}
            </div>

            {/* Ingestion: Image Upload & Raw Input */}
            <div style={{ display: "flex", gap: "0.75rem", alignItems: "center" }}>
              <input
                type="file"
                ref={fileInputRef}
                accept="image/*"
                style={{ display: "none" }}
                onChange={handleImageUpload}
              />
              <button
                className="btn-secondary"
                style={{ fontSize: "0.8rem", padding: "0.5rem 0.85rem" }}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={14} /> Scan / Upload QR Image
              </button>
            </div>
          </div>
          <h3 style={{ fontSize: "1.1rem", fontWeight: 700, display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <Database size={20} color={verdict?.dimension2Ledger === "ACTIVE" ? "#10b981" : "#f59e0b"} />
            Online Ledger Status
          </h3>
          <p style={{ fontSize: "0.825rem", color: "var(--text-secondary)", marginTop: "0.4rem" }}>
            Zero-gas <code style={{ color: "#38bdf8" }}>eth_call</code> querying Hyperledger Besu registry for revocation, supersession, and authority.
          </p>
          <div style={{ marginTop: "1rem", fontSize: "0.75rem", fontFamily: "var(--font-mono)", background: "rgba(0,0,0,0.3)", padding: "0.6rem", borderRadius: "var(--radius-sm)" }}>
            <div>Substatus: {verdict?.ledgerDetails?.authorizationSubstatus || "N/A"}</div>
            <div>Superseded: {verdict?.ledgerDetails?.isSuperseded ? "YES (Pointer followed)" : "NO"}</div>
          </div>
        </div>

        {/* Dimension 3: Physical Inspection */}
        <div className="glass-card" style={{ padding: "1.5rem", borderTop: dimension3State === "MATCHED" ? "4px solid #10b981" : dimension3State === "MISMATCH" ? "4px solid #f43f5e" : "4px solid #38bdf8" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
            <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
              Dimension 3
          {/* Raw Input Bar */}
          <div className="glass-card" style={{ padding: "1rem 1.5rem", display: "flex", gap: "0.75rem", alignItems: "center" }}>
            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)", fontWeight: 700, whiteSpace: "nowrap" }}>
              Ingest Payload / URL:
            </span>
            <span className={`badge ${dimension3State === "MATCHED" ? "badge-success" : dimension3State === "MISMATCH" ? "badge-danger" : "badge-c1"}`}>
              {dimension3State}
            </span>
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Paste raw Base64URL payload or https://univeri.edu/verify#payload..."
              style={{
                flex: 1,
                background: "rgba(0,0,0,0.4)",
                border: "1px solid var(--border-color)",
                borderRadius: "var(--radius-sm)",
                padding: "0.5rem 0.75rem",
                color: "#e2e8f0",
                fontSize: "0.8rem",
                fontFamily: "var(--font-mono)",
              }}
            />
            <button
              className="btn-primary"
              style={{ fontSize: "0.8rem", padding: "0.5rem 1rem", whiteSpace: "nowrap" }}
              onClick={() => verifyArbitraryPayload(manualInput)}
            >
              Verify Ingested
            </button>
          </div>
          <h3 style={{ fontSize: "1.1rem", fontWeight: 700, display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <Eye size={20} color={dimension3State === "MATCHED" ? "#10b981" : dimension3State === "MISMATCH" ? "#f43f5e" : "#38bdf8"} />
            Physical Document Inspection
          </h3>
          <p style={{ fontSize: "0.825rem", color: "var(--text-secondary)", marginTop: "0.4rem" }}>
            Evaluator manual cross-examination comparing authentic on-screen claims to physical diploma.
          </p>
          <div style={{ marginTop: "1rem", fontSize: "0.75rem", fontFamily: "var(--font-mono)", background: "rgba(0,0,0,0.3)", padding: "0.6rem", borderRadius: "var(--radius-sm)" }}>
            <div>Cross-Check: {dimension3State === "MATCHED" ? "CONFIRMED MATCH" : dimension3State === "MISMATCH" ? "FRAUD DETECTED" : "Awaiting Inspector"}</div>
            <div>Fields Verified: {[physicalNameChecked, physicalRegChecked, physicalDegreeChecked, physicalYearChecked, physicalCgpaChecked].filter(Boolean).length} / 5</div>
          </div>
        </div>
      </div>

      {/* Main Dual-Column: Authenticated Claims vs Physical Diploma Cross-Check */}
      <div style={{ display: "grid", gridTemplateColumns: "1.1fr 0.9fr", gap: "2rem", alignItems: "start" }}>
        {/* Left Column: Authoritative Credential Typography & Claims */}
        <div className="glass-card" style={{ padding: "2rem", display: "flex", flexDirection: "column", gap: "1.5rem" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--border-color)", paddingBottom: "1rem" }}>
            <div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", fontWeight: 700, textTransform: "uppercase" }}>
                Step 3: Authenticated Screen Claims
          {/* Grid: 3 Evaluation Dimensions */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "1.25rem" }}>
            {/* Dimension 1: Cryptographic Proof */}
            <div className="glass-card" style={{ padding: "1.5rem", borderTop: verdict?.dimension1Crypto === "VALID" ? "4px solid #10b981" : "4px solid #f43f5e" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
                <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
                  Dimension 1
                </span>
                <span className={`badge ${verdict?.dimension1Crypto === "VALID" ? "badge-success" : "badge-danger"}`}>
                  {verdict?.dimension1Crypto === "VALID" ? "VALID" : "INVALID_PROOF"}
                </span>
              </div>
              <h2 style={{ fontSize: "1.35rem", fontWeight: 800, marginTop: "0.2rem" }}>
                Cryptographically Authenticated Record
              </h2>
            </div>
            <div className="badge badge-c2" style={{ fontSize: "0.8rem", padding: "0.4rem 0.8rem" }}>
              SRM Institute of Science and Technology
            </div>
          </div>

          {/* High-Legibility Typography Display */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1.25rem" }}>
            <div style={{ gridColumn: "span 2", background: "rgba(99, 102, 241, 0.08)", padding: "1.25rem", borderRadius: "var(--radius-md)", border: "1px solid rgba(99, 102, 241, 0.2)" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 600, textTransform: "uppercase" }}>
                Graduate Student Name
              <h3 style={{ fontSize: "1.1rem", fontWeight: 700, display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <ShieldCheck size={20} color={verdict?.dimension1Crypto === "VALID" ? "#10b981" : "#f43f5e"} />
                Cryptographic Proof
              </h3>
              <p style={{ fontSize: "0.825rem", color: "var(--text-secondary)", marginTop: "0.4rem" }}>
                RFC 6962 SHA-256 root recalculation climbing tree with sibling hashes from QR payload.
              </p>
              <div style={{ marginTop: "1rem", fontSize: "0.75rem", fontFamily: "var(--font-mono)", background: "rgba(0,0,0,0.3)", padding: "0.6rem", borderRadius: "var(--radius-sm)" }}>
                <div>Root: {verdict?.recomputedRootHex ? `${verdict.recomputedRootHex.slice(0, 18)}...` : "Calculating..."}</div>
                <div>Status: {verdict?.dimension1Crypto === "VALID" ? "Proof Arithmetically Correct" : "Proof Mismatch"}</div>
              </div>
              <div style={{ fontSize: "1.5rem", fontWeight: 800, color: "#fff", marginTop: "0.25rem" }}>
                {verdict?.claims?.studentName || DEFAULT_SRMIST_STUDENT.studentName}
              </div>
            </div>

            <div style={{ background: "rgba(255, 255, 255, 0.03)", padding: "1rem", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 600, textTransform: "uppercase" }}>
                Registration Number
            {/* Dimension 2: Ledger Status */}
            <div className="glass-card" style={{ padding: "1.5rem", borderTop: verdict?.dimension2Ledger === "ACTIVE" ? "4px solid #10b981" : "4px solid #f59e0b" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
                <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
                  Dimension 2
                </span>
                <span className={`badge ${verdict?.dimension2Ledger === "ACTIVE" ? "badge-success" : "badge-danger"}`}>
                  {verdict?.dimension2Ledger}
                </span>
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 700, color: "#38bdf8", marginTop: "0.25rem", fontFamily: "var(--font-mono)" }}>
                {verdict?.claims?.registrationNumber || DEFAULT_SRMIST_STUDENT.registrationNumber}
              <h3 style={{ fontSize: "1.1rem", fontWeight: 700, display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <Database size={20} color={verdict?.dimension2Ledger === "ACTIVE" ? "#10b981" : "#f59e0b"} />
                Online Ledger Status
              </h3>
              <p style={{ fontSize: "0.825rem", color: "var(--text-secondary)", marginTop: "0.4rem" }}>
                Zero-gas <code style={{ color: "#38bdf8" }}>eth_call</code> querying Hyperledger Besu registry.
              </p>
              <div style={{ marginTop: "1rem", fontSize: "0.75rem", fontFamily: "var(--font-mono)", background: "rgba(0,0,0,0.3)", padding: "0.6rem", borderRadius: "var(--radius-sm)" }}>
                <div>Substatus: {verdict?.ledgerDetails?.authorizationSubstatus || "N/A"}</div>
                <div>Superseded: {verdict?.ledgerDetails?.isSuperseded ? "YES (Lineage Continuity)" : "NO"}</div>
              </div>
            </div>

            <div style={{ background: "rgba(255, 255, 255, 0.03)", padding: "1rem", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 600, textTransform: "uppercase" }}>
                Graduation Year
            {/* Dimension 3: Physical Inspection */}
            <div className="glass-card" style={{ padding: "1.5rem", borderTop: dimension3State === "MATCHED" ? "4px solid #10b981" : dimension3State === "MISMATCH" ? "4px solid #f43f5e" : "4px solid #38bdf8" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
                <span style={{ fontSize: "0.75rem", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase" }}>
                  Dimension 3
                </span>
                <span className={`badge ${dimension3State === "MATCHED" ? "badge-success" : dimension3State === "MISMATCH" ? "badge-danger" : "badge-c1"}`}>
                  {dimension3State}
                </span>
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 700, color: "#fff", marginTop: "0.25rem" }}>
                {verdict?.claims?.graduationYear || DEFAULT_SRMIST_STUDENT.graduationYear}
              <h3 style={{ fontSize: "1.1rem", fontWeight: 700, display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <Eye size={20} color={dimension3State === "MATCHED" ? "#10b981" : dimension3State === "MISMATCH" ? "#f43f5e" : "#38bdf8"} />
                Physical Document Inspection
              </h3>
              <p style={{ fontSize: "0.825rem", color: "var(--text-secondary)", marginTop: "0.4rem" }}>
                Evaluator manual cross-examination comparing authentic screen claims to paper diploma.
              </p>
              <div style={{ marginTop: "1rem", fontSize: "0.75rem", fontFamily: "var(--font-mono)", background: "rgba(0,0,0,0.3)", padding: "0.6rem", borderRadius: "var(--radius-sm)" }}>
                <div>Cross-Check: {dimension3State === "MATCHED" ? "CONFIRMED MATCH" : dimension3State === "MISMATCH" ? "FRAUD DETECTED" : "Awaiting Inspector"}</div>
                <div>Fields Verified: {[physicalNameChecked, physicalRegChecked, physicalDegreeChecked, physicalYearChecked, physicalCgpaChecked].filter(Boolean).length} / 5</div>
              </div>
            </div>
          </div>

            <div style={{ gridColumn: "span 2", background: "rgba(255, 255, 255, 0.03)", padding: "1rem", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 600, textTransform: "uppercase" }}>
                Conferred Degree
          {/* Main Dual-Column: Authenticated Claims vs Physical Diploma Cross-Check */}
          <div style={{ display: "grid", gridTemplateColumns: "1.1fr 0.9fr", gap: "2rem", alignItems: "start" }}>
            {/* Left: Authoritative Screen Claims */}
            <div className="glass-card" style={{ padding: "2rem", display: "flex", flexDirection: "column", gap: "1.5rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "1px solid var(--border-color)", paddingBottom: "1rem" }}>
                <div>
                  <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", fontWeight: 700, textTransform: "uppercase" }}>
                    Step 3: Authenticated Screen Claims
                  </div>
                  <h2 style={{ fontSize: "1.35rem", fontWeight: 800, marginTop: "0.2rem" }}>
                    Cryptographically Authenticated Record
                  </h2>
                </div>
                <div className="badge badge-c2" style={{ fontSize: "0.8rem", padding: "0.4rem 0.8rem" }}>
                  SRM Institute of Science and Technology
                </div>
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 700, color: "#fff", marginTop: "0.25rem" }}>
                {verdict?.claims?.degree || DEFAULT_SRMIST_STUDENT.degree}
              </div>
            </div>

            <div style={{ gridColumn: "span 2", background: "rgba(16, 185, 129, 0.08)", padding: "1.25rem", borderRadius: "var(--radius-md)", border: "1px solid rgba(16, 185, 129, 0.25)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontSize: "0.75rem", color: "#34d399", fontWeight: 700, textTransform: "uppercase" }}>
                  Authoritative CGPA (10.00 Scale)
              {/* High-Legibility Typography Display */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1.25rem" }}>
                <div style={{ gridColumn: "span 2", background: "rgba(99, 102, 241, 0.08)", padding: "1.25rem", borderRadius: "var(--radius-md)", border: "1px solid rgba(99, 102, 241, 0.2)" }}>
                  <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 600, textTransform: "uppercase" }}>
                    Graduate Student Name
                  </div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 800, color: "#fff", marginTop: "0.25rem" }}>
                    {verdict?.claims?.studentName || DEFAULT_SRMIST_STUDENT.studentName}
                  </div>
                </div>
                <div style={{ fontSize: "2rem", fontWeight: 900, color: "#34d399", marginTop: "0.1rem" }}>
                  {verdict?.claims?.cgpa || DEFAULT_SRMIST_STUDENT.cgpa}

                <div style={{ background: "rgba(255, 255, 255, 0.03)", padding: "1rem", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
                  <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 600, textTransform: "uppercase" }}>
                    Registration Number
                  </div>
                  <div style={{ fontSize: "1.15rem", fontWeight: 700, color: "#38bdf8", marginTop: "0.25rem", fontFamily: "var(--font-mono)" }}>
                    {verdict?.claims?.registrationNumber || DEFAULT_SRMIST_STUDENT.registrationNumber}
                  </div>
                </div>

                <div style={{ background: "rgba(255, 255, 255, 0.03)", padding: "1rem", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
                  <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 600, textTransform: "uppercase" }}>
                    Graduation Year
                  </div>
                  <div style={{ fontSize: "1.15rem", fontWeight: 700, color: "#fff", marginTop: "0.25rem" }}>
                    {verdict?.claims?.graduationYear || DEFAULT_SRMIST_STUDENT.graduationYear}
                  </div>
                </div>

                <div style={{ gridColumn: "span 2", background: "rgba(255, 255, 255, 0.03)", padding: "1rem", borderRadius: "var(--radius-md)", border: "1px solid var(--border-color)" }}>
                  <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 600, textTransform: "uppercase" }}>
                    Conferred Degree
                  </div>
                  <div style={{ fontSize: "1.15rem", fontWeight: 700, color: "#fff", marginTop: "0.25rem" }}>
                    {verdict?.claims?.degree || DEFAULT_SRMIST_STUDENT.degree}
                  </div>
                </div>

                <div style={{ gridColumn: "span 2", background: "rgba(16, 185, 129, 0.08)", padding: "1.25rem", borderRadius: "var(--radius-md)", border: "1px solid rgba(16, 185, 129, 0.25)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontSize: "0.75rem", color: "#34d399", fontWeight: 700, textTransform: "uppercase" }}>
                      Authoritative CGPA (10.00 Scale)
                    </div>
                    <div style={{ fontSize: "2rem", fontWeight: 900, color: "#34d399", marginTop: "0.1rem" }}>
                      {verdict?.claims?.cgpa || DEFAULT_SRMIST_STUDENT.cgpa}
                    </div>
                  </div>
                  <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", textAlign: "right" }}>
                    <div>Strict RFC 8785 Format</div>
                    <div>Two-decimal fixed string</div>
                  </div>
                </div>
              </div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", textAlign: "right" }}>
                <div>Strict RFC 8785 Format</div>
                <div>Two-decimal fixed string</div>
              </div>
            </div>
          </div>

          {/* Transport Hash Fragment Info */}
          <div style={{ borderTop: "1px solid var(--border-color)", paddingTop: "1rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 700 }}>
                RFC 1950 zlib-DEFLATE URL Payload ({rawHashInput.length} chars Base64URL):
              </span>
              <button
                onClick={handleCopy}
            {/* Right: Physical Parchment Diploma Preview & Cross-Examination Protocol */}
            <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
              {/* Physical Diploma Simulation Card */}
              <div
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#38bdf8",
                  cursor: "pointer",
                  fontSize: "0.75rem",
                  display: "flex",
                  alignItems: "center",
                  gap: "0.3rem",
                  background: "#faf7ee",
                  color: "#1e293b",
                  borderRadius: "var(--radius-md)",
                  padding: "1.75rem",
                  boxShadow: "0 10px 30px rgba(0,0,0,0.5)",
                  border: "6px double #d4af37",
                  position: "relative",
                }}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? "Copied" : "Copy URL"}
              </button>
            </div>
            <div
              style={{
                fontSize: "0.725rem",
                fontFamily: "var(--font-mono)",
                background: "rgba(0,0,0,0.4)",
                padding: "0.6rem",
                borderRadius: "var(--radius-sm)",
                wordBreak: "break-all",
                maxHeight: "70px",
                overflowY: "auto",
                color: "#94a3b8",
              }}
            >
              {urlHashPayload}
            </div>
          </div>
        </div>
                <div style={{ textAlign: "center", borderBottom: "1px solid #e2d9c2", paddingBottom: "0.75rem" }}>
                  <div style={{ fontSize: "0.75rem", fontWeight: 800, color: "#854d0e", letterSpacing: "0.1em", textTransform: "uppercase" }}>
                    SRM Institute of Science and Technology
                  </div>
                  <div style={{ fontSize: "1.15rem", fontWeight: 800, fontFamily: "serif", color: "#1e1e1e", marginTop: "0.2rem" }}>
                    Physical Parchment Diploma
                  </div>
                </div>

        {/* Right Column: Physical Parchment Diploma Preview & Cross-Examination Protocol */}
        <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
          {/* Physical Diploma Simulation Card */}
          <div
            style={{
              background: "#faf7ee",
              color: "#1e293b",
              borderRadius: "var(--radius-md)",
              padding: "1.75rem",
              boxShadow: "0 10px 30px rgba(0,0,0,0.5)",
              border: "6px double #d4af37",
              position: "relative",
            }}
          >
            <div style={{ textAlign: "center", borderBottom: "1px solid #e2d9c2", paddingBottom: "0.75rem" }}>
              <div style={{ fontSize: "0.75rem", fontWeight: 800, color: "#854d0e", letterSpacing: "0.1em", textTransform: "uppercase" }}>
                SRM Institute of Science and Technology
              </div>
              <div style={{ fontSize: "1.15rem", fontWeight: 800, fontFamily: "serif", color: "#1e1e1e", marginTop: "0.2rem" }}>
                Physical Parchment Diploma
              </div>
            </div>
                <div style={{ marginTop: "1rem", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase" }}>Student Name on Paper</div>
                    <div style={{ fontSize: "1.1rem", fontWeight: 800, fontFamily: "serif", color: "#0f172a" }}>
                      {parchmentName}
                    </div>

            <div style={{ marginTop: "1rem", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase" }}>Student Name on Paper</div>
                <div style={{ fontSize: "1.1rem", fontWeight: 800, fontFamily: "serif", color: "#0f172a" }}>
                  {parchmentName}
                    <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", marginTop: "0.5rem" }}>Printed CGPA on Paper</div>
                    <div
                      style={{
                        fontSize: "1.35rem",
                        fontWeight: 900,
                        fontFamily: "serif",
                        color: parchmentCgpa !== verdict?.claims?.cgpa ? "#dc2626" : "#0f172a",
                      }}
                    >
                      {parchmentCgpa}
                      {parchmentCgpa !== verdict?.claims?.cgpa && (
                        <span style={{ fontSize: "0.75rem", color: "#dc2626", fontWeight: 700, marginLeft: "0.5rem" }}>
                          [Tampered]
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Scannable 2D QR Code Version 21 (4.4 x 4.4 cm footprint) */}
                  <div style={{ textAlign: "center" }}>
                    {qrDataUrl && (
                      <img
                        src={qrDataUrl}
                        alt="uniVeri QR Code"
                        style={{
                          width: "110px",
                          height: "110px",
                          border: "2px solid #0f172a",
                          borderRadius: "4px",
                        }}
                      />
                    )}
                    <div style={{ fontSize: "0.65rem", color: "#64748b", marginTop: "0.25rem", fontWeight: 600 }}>
                      4.4 × 4.4 cm (Quiet Zone)
                    </div>
                  </div>
                </div>

                <div style={{ fontSize: "0.7rem", color: "#64748b", textTransform: "uppercase", marginTop: "0.5rem" }}>Printed CGPA on Paper</div>
                <div
                  style={{
                    fontSize: "1.35rem",
                    fontWeight: 900,
                    fontFamily: "serif",
                    color: parchmentCgpa !== verdict?.claims?.cgpa ? "#dc2626" : "#0f172a",
                  }}
                >
                  {parchmentCgpa}
                  {parchmentCgpa !== verdict?.claims?.cgpa && (
                    <span style={{ fontSize: "0.75rem", color: "#dc2626", fontWeight: 700, marginLeft: "0.5rem" }}>
                      [Tampered]
                {parchmentCgpa !== verdict?.claims?.cgpa && (
                  <div style={{ marginTop: "1rem", background: "rgba(220, 38, 38, 0.1)", border: "1px solid #dc2626", padding: "0.6rem", borderRadius: "var(--radius-sm)", fontSize: "0.775rem", color: "#b91c1c" }}>
                    <strong>CUJ 3 Attack Scenario Active:</strong> The physical paper has forged CGPA <code style={{ fontWeight: 800 }}>9.95</code>, while the authentic cryptographic QR payload encodes <code style={{ fontWeight: 800 }}>8.85</code>.
                  </div>
                )}
              </div>

              {/* Interactive Human Inspector Checklist */}
              <div className="glass-card" style={{ padding: "1.5rem" }}>
                <h3 style={{ fontSize: "1.05rem", fontWeight: 700, marginBottom: "0.5rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <CheckSquare size={18} color="#38bdf8" />
                  Human Inspector Cross-Check Protocol
                </h3>
                <p style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginBottom: "1rem" }}>
                  Force explicit physical comparison between the paper document in hand and the authenticated screen claims:
                </p>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
                    <input
                      type="checkbox"
                      checked={physicalNameChecked}
                      onChange={(e) => setPhysicalNameChecked(e.target.checked)}
                    />
                    <span>Student Name matches: <strong>{verdict?.claims?.studentName}</strong></span>
                  </label>

                  <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
                    <input
                      type="checkbox"
                      checked={physicalRegChecked}
                      onChange={(e) => setPhysicalRegChecked(e.target.checked)}
                    />
                    <span>Registration No. matches: <strong>{verdict?.claims?.registrationNumber}</strong></span>
                  </label>

                  <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
                    <input
                      type="checkbox"
                      checked={physicalDegreeChecked}
                      onChange={(e) => setPhysicalDegreeChecked(e.target.checked)}
                    />
                    <span>Degree title matches: <strong>{verdict?.claims?.degree}</strong></span>
                  </label>

                  <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
                    <input
                      type="checkbox"
                      checked={physicalYearChecked}
                      onChange={(e) => setPhysicalYearChecked(e.target.checked)}
                    />
                    <span>Graduation Year matches: <strong>{verdict?.claims?.graduationYear}</strong></span>
                  </label>

                  <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
                    <input
                      type="checkbox"
                      checked={physicalCgpaChecked}
                      onChange={(e) => setPhysicalCgpaChecked(e.target.checked)}
                    />
                    <span>
                      CGPA matches on-screen: <strong>{verdict?.claims?.cgpa}</strong>{" "}
                      {parchmentCgpa !== verdict?.claims?.cgpa && <span style={{ color: "#f43f5e" }}>(Paper says {parchmentCgpa}!)</span>}
                    </span>
                  )}
                  </label>
                </div>
              </div>

              {/* Scannable 2D QR Code Version 21 (4.4 x 4.4 cm footprint) */}
              <div style={{ textAlign: "center" }}>
                {qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt="uniVeri QR Code"
                {/* Verdict Action Buttons */}
                <div style={{ marginTop: "1.5rem", display: "flex", gap: "0.75rem" }}>
                  <button
                    className="btn-primary"
                    style={{
                      width: "110px",
                      height: "110px",
                      border: "2px solid #0f172a",
                      borderRadius: "4px",
                      flex: 1,
                      background: allCheckboxesChecked ? "linear-gradient(135deg, #10b981, #059669)" : "rgba(255,255,255,0.1)",
                      cursor: allCheckboxesChecked ? "pointer" : "not-allowed",
                      opacity: allCheckboxesChecked ? 1 : 0.6,
                    }}
                  />
                )}
                <div style={{ fontSize: "0.65rem", color: "#64748b", marginTop: "0.25rem", fontWeight: 600 }}>
                  4.4 × 4.4 cm (Quiet Zone)
                    disabled={!allCheckboxesChecked}
                    onClick={() => setDimension3State("MATCHED")}
                  >
                    <CheckCircle size={16} /> Confirm Physical Match
                  </button>

                  <button
                    className="btn-secondary"
                    style={{
                      flex: 1,
                      background: "rgba(244, 63, 94, 0.15)",
                      color: "#fb7185",
                      borderColor: "rgba(244, 63, 94, 0.3)",
                    }}
                    onClick={() => setDimension3State("MISMATCH")}
                  >
                    <XCircle size={16} /> Flag Physical Mismatch
                  </button>
                </div>
              </div>
            </div>

            {parchmentCgpa !== verdict?.claims?.cgpa && (
              <div style={{ marginTop: "1rem", background: "rgba(220, 38, 38, 0.1)", border: "1px solid #dc2626", padding: "0.6rem", borderRadius: "var(--radius-sm)", fontSize: "0.775rem", color: "#b91c1c" }}>
                <strong>CUJ 3 Attack Scenario Active:</strong> The physical paper has forged CGPA <code style={{ fontWeight: 800 }}>9.95</code>, while the authentic cryptographic QR payload encodes <code style={{ fontWeight: 800 }}>8.85</code>.
              </div>
            )}
          </div>

          {/* Interactive Human Inspector Checklist */}
          <div className="glass-card" style={{ padding: "1.5rem" }}>
            <h3 style={{ fontSize: "1.05rem", fontWeight: 700, marginBottom: "0.5rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <CheckSquare size={18} color="#38bdf8" />
              Human Inspector Cross-Check Protocol
            </h3>
            <p style={{ fontSize: "0.8rem", color: "var(--text-secondary)", marginBottom: "1rem" }}>
              Force explicit physical comparison between the paper document in hand and the authenticated screen claims:
        </>
      ) : (
        /* Registrar Batch Issuance Studio (CUJ 1) */
        <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
          <div className="glass-card" style={{ padding: "2rem" }}>
            <h2 style={{ fontSize: "1.35rem", fontWeight: 800, marginBottom: "0.5rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <QrCode size={22} color="#8b5cf6" />
              University Registrar: Cohort Batch Issuance Studio (CUJ 1)
            </h2>
            <p style={{ color: "var(--text-secondary)", fontSize: "0.9rem", marginBottom: "1.5rem" }}>
              Configure a graduation cohort of $N$ students, serialize them into RFC 8785 JCS, compute RFC 6962 SHA-256 Merkle root, extract individual logarithmic audit proofs, and generate printable diplomas with self-contained QR codes.
            </p>

            <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "1.25rem", marginBottom: "1.5rem" }}>
              <div>
                <label style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 700, textTransform: "uppercase" }}>
                  Cohort Size (N):
                </label>
                <input
                  type="checkbox"
                  checked={physicalNameChecked}
                  onChange={(e) => setPhysicalNameChecked(e.target.checked)}
                  type="number"
                  min="2"
                  max="1000"
                  value={cohortSize}
                  onChange={(e) => setCohortSize(parseInt(e.target.value) || 100)}
                  style={{ width: "100%", background: "rgba(0,0,0,0.3)", border: "1px solid var(--border-color)", padding: "0.6rem", color: "#fff", borderRadius: "var(--radius-sm)", marginTop: "0.3rem" }}
                />
                <span>Student Name matches: <strong>{verdict?.claims?.studentName}</strong></span>
              </label>
              </div>

              <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
              <div>
                <label style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 700, textTransform: "uppercase" }}>
                  Candidate 1 Name:
                </label>
                <input
                  type="checkbox"
                  checked={physicalRegChecked}
                  onChange={(e) => setPhysicalRegChecked(e.target.checked)}
                  type="text"
                  value={customStudentName}
                  onChange={(e) => setCustomStudentName(e.target.value)}
                  style={{ width: "100%", background: "rgba(0,0,0,0.3)", border: "1px solid var(--border-color)", padding: "0.6rem", color: "#fff", borderRadius: "var(--radius-sm)", marginTop: "0.3rem" }}
                />
                <span>Registration No. matches: <strong>{verdict?.claims?.registrationNumber}</strong></span>
              </label>
              </div>

              <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
              <div>
                <label style={{ fontSize: "0.75rem", color: "var(--text-muted)", fontWeight: 700, textTransform: "uppercase" }}>
                  Candidate 1 CGPA (10.00 scale):
                </label>
                <input
                  type="checkbox"
                  checked={physicalDegreeChecked}
                  onChange={(e) => setPhysicalDegreeChecked(e.target.checked)}
                  type="text"
                  value={customStudentCgpa}
                  onChange={(e) => setCustomStudentCgpa(e.target.value)}
                  style={{ width: "100%", background: "rgba(0,0,0,0.3)", border: "1px solid var(--border-color)", padding: "0.6rem", color: "#fff", borderRadius: "var(--radius-sm)", marginTop: "0.3rem" }}
                />
                <span>Degree title matches: <strong>{verdict?.claims?.degree}</strong></span>
              </label>
              </div>
            </div>

              <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
                <input
                  type="checkbox"
                  checked={physicalYearChecked}
                  onChange={(e) => setPhysicalYearChecked(e.target.checked)}
                />
                <span>Graduation Year matches: <strong>{verdict?.claims?.graduationYear}</strong></span>
              </label>
            <button
              className="btn-primary"
              onClick={handleGenerateCohort}
              style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
            >
              <Layers size={16} /> Compute RFC 6962 Tree & Cohort Roots
            </button>
          </div>

              <label style={{ display: "flex", alignItems: "center", gap: "0.6rem", cursor: "pointer", fontSize: "0.85rem" }}>
                <input
                  type="checkbox"
                  checked={physicalCgpaChecked}
                  onChange={(e) => setPhysicalCgpaChecked(e.target.checked)}
                />
                <span>
                  CGPA matches on-screen: <strong>{verdict?.claims?.cgpa}</strong>{" "}
                  {parchmentCgpa !== verdict?.claims?.cgpa && <span style={{ color: "#f43f5e" }}>(Paper says {parchmentCgpa}!)</span>}
                </span>
              </label>
            </div>
          {generatedTree && (
            <div className="glass-card" style={{ padding: "2rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "1rem" }}>
                <div>
                  <h3 style={{ fontSize: "1.15rem", fontWeight: 700 }}>
                    Published Cohort ({generatedTree.getLeafCount()} Students)
                  </h3>
                  <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginTop: "0.2rem", fontFamily: "var(--font-mono)" }}>
                    Merkle Root: {generatedTree.getRootHex()}
                  </div>
                </div>
                <span className="badge badge-success">32-Byte Commitment Ready</span>
              </div>

            {/* Verdict Action Buttons */}
            <div style={{ marginTop: "1.5rem", display: "flex", gap: "0.75rem" }}>
              <button
                className="btn-primary"
                style={{
                  flex: 1,
                  background: allCheckboxesChecked ? "linear-gradient(135deg, #10b981, #059669)" : "rgba(255,255,255,0.1)",
                  cursor: allCheckboxesChecked ? "pointer" : "not-allowed",
                  opacity: allCheckboxesChecked ? 1 : 0.6,
                }}
                disabled={!allCheckboxesChecked}
                onClick={handleConfirmMatch}
              >
                <CheckCircle size={16} />
                Confirm Physical Match
              </button>

              <button
                className="btn-secondary"
                style={{
                  flex: 1,
                  background: "rgba(244, 63, 94, 0.15)",
                  color: "#fb7185",
                  borderColor: "rgba(244, 63, 94, 0.3)",
                }}
                onClick={handleFlagMismatch}
              >
                <XCircle size={16} />
                Flag Physical Mismatch
              </button>
              {/* Student Proof Table */}
              <div style={{ maxHeight: "300px", overflowY: "auto", border: "1px solid var(--border-color)", borderRadius: "var(--radius-sm)" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.825rem", textAlign: "left" }}>
                  <thead style={{ background: "rgba(255,255,255,0.05)", position: "sticky", top: 0 }}>
                    <tr>
                      <th style={{ padding: "0.6rem 1rem" }}>Index</th>
                      <th style={{ padding: "0.6rem 1rem" }}>Student</th>
                      <th style={{ padding: "0.6rem 1rem" }}>CGPA</th>
                      <th style={{ padding: "0.6rem 1rem" }}>Proof Length</th>
                      <th style={{ padding: "0.6rem 1rem" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: Math.min(generatedTree.getLeafCount(), 20) }).map((_, i) => {
                      const proofLen = getExpectedProofLength(i, generatedTree.getLeafCount());
                      return (
                        <tr key={i} style={{ borderBottom: "1px solid var(--border-color)", background: i === selectedStudentIndex ? "rgba(99,102,241,0.1)" : "transparent" }}>
                          <td style={{ padding: "0.6rem 1rem", fontFamily: "var(--font-mono)" }}>#{i}</td>
                          <td style={{ padding: "0.6rem 1rem" }}>{i === 0 ? customStudentName : `SRMIST Candidate ${i + 1}`}</td>
                          <td style={{ padding: "0.6rem 1rem", fontWeight: 700, color: "#34d399" }}>{i === 0 ? customStudentCgpa : (7.5 + (i % 250) / 100).toFixed(2)}</td>
                          <td style={{ padding: "0.6rem 1rem" }}>{proofLen} hashes ({proofLen * 32} bytes)</td>
                          <td style={{ padding: "0.6rem 1rem" }}>
                            <button
                              className="btn-secondary"
                              style={{ fontSize: "0.75rem", padding: "0.3rem 0.6rem" }}
                              onClick={() => handleSelectGraduateForInspection(i)}
                            >
                              Verify in Portal <ArrowRight size={12} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
};

