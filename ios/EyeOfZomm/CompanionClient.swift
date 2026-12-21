import CryptoKit
import EOZCore
import Foundation
import Security

final class CompanionClient: NSObject, URLSessionTaskDelegate, Sendable {
    let pairing: Pairing

    init(pairing: Pairing) { self.pairing = pairing }

    enum Failure: LocalizedError, Equatable {
        case rejected, waiting, invalid

        var errorDescription: String? {
            switch self {
            case .rejected: "That code is no longer valid. Copy a new pairing code from the desktop."
            case .waiting: "Waiting for Eye of Zomm to publish its session."
            case .invalid: "The desktop returned an unsupported session response."
            }
        }
    }

    func poll(update: @MainActor (Result<CompanionSnapshot, Error>) -> Void) async {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 5
        configuration.timeoutIntervalForResource = 8
        configuration.allowsCellularAccess = false
        configuration.tlsMinimumSupportedProtocolVersion = .TLSv12
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
        defer { session.invalidateAndCancel() }

        while !Task.isCancelled {
            do {
                let value = try await fetch(session)
                try Task.checkCancellation()
                await update(.success(value))
            } catch {
                guard !Task.isCancelled else { return }
                await update(.failure(error))
                if let failure = error as? Failure, failure == .rejected { return }
                if let error = error as? URLError, error.code == .cancelled || error.code == .serverCertificateUntrusted { return }
            }
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
        }
    }

    private func fetch(_ session: URLSession) async throws -> CompanionSnapshot {
        var request = URLRequest(url: pairing.endpoint)
        request.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse else { throw Failure.invalid }
        switch http.statusCode {
        case 200: break
        case 401: throw Failure.rejected
        case 503: throw Failure.waiting
        default: throw Failure.invalid
        }
        guard http.expectedContentLength <= 4096, http.mimeType == "application/json" else { throw Failure.invalid }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 4096 else { throw Failure.invalid }
            data.append(byte)
        }
        let result = try JSONDecoder().decode(CompanionSnapshot.self, from: data)
        guard result.schemaVersion == 1 else { throw Failure.invalid }
        return result
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        guard space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
              space.host == pairing.host, space.port == 53149,
              let trust = space.serverTrust,
              let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate], let certificate = chain.first else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        // Trust exactly the DER leaf handed to the user by this desktop. Never
        // fall back to system trust (including for an otherwise valid server).
        let digest = SHA256.hash(data: SecCertificateCopyData(certificate) as Data)
        let actual = digest.map { String(format: "%02x", $0) }.joined()
        guard actual == pairing.fingerprint else {
            completionHandler(.cancelAuthenticationChallenge, nil)
            return
        }
        completionHandler(.useCredential, URLCredential(trust: trust))
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
