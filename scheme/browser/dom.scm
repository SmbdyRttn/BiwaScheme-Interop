;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; Window Procedures
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
(define (local-storage)
  (js-invoke window local-storage))

(define (session-storage)
  (js-invoke window session-storage))

(define (set-timeout procedure delay-ms . args)
  (js-invoke window set-timeout 
    (js-closure 
      (lambda () (apply procedure args))) 
    delay-ms))

(define (clear-timeout id)
  (js-invoke window clear-timeout id))

(define (set-interval procedure delay-ms . args)
  (js-invoke window set-interval 
    (js-closure 
      (lambda () (apply procedure args))) 
    delay-ms))

(define (clear-interval id)
  (js-invoke window clear-interval id))


(define-macro (after delay-ms . body)
  `(set-timeout
    (lambda ()
      ,@body)
    ,delay-ms))


;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;
;; Document Procedures
;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;;

(define (get-element-by-id id)
  (js-invoke document get-element-by-id id))

(define (create-element tag)
  (js-invoke document create-element tag))

(define (create-text-node node)
  (js-invoke document create-text-node node))